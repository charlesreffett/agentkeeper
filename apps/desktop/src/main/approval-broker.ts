import { randomUUID } from 'node:crypto'
import type {
  HarnessApprovalChannel,
  HarnessApprovalDecision,
  HarnessApprovalOption,
  HarnessApprovalRequest,
} from '@agentkeeper/core'
import type { Approval, ApprovalDecider, ApprovalStatus } from '../shared/ipc-contract'
import { t } from './translate'
import { evaluateCommand, type CommandPolicy, type PolicyVerdict } from './command-policy'

export const DEFAULT_APPROVAL_TIMEOUT_MS = 30 * 60_000

// Sent to the model as the denial reason, so they stay in English.
const MODEL_TEXT = {
  stopped: 'Session stopped.', // i18n-ignore: model-facing
  expired: 'No one answered the approval request in time.', // i18n-ignore: model-facing
  denied: 'The user denied this action.', // i18n-ignore: model-facing
  forbidden: 'Blocked by the command policy', // i18n-ignore: model-facing
}

export interface ApprovalStore {
  insert(approval: Approval): void
  update(approval: Approval): void
  /** Rows still pending from an earlier run. Their agents are gone. */
  expireAllPending(now: number): number
}

export interface ApprovalBrokerDeps {
  store: ApprovalStore
  publish(approval: Approval): void
  now?: () => number
  timeoutMs?: number
}

export interface ApprovalContext {
  agentLocalId: string
  sessionLocalId: string
  agentLabel?: string | null
  /** Read per request so rules added mid-session apply to the next one. */
  policy?: () => CommandPolicy
}

export function forbiddenMessage(verdict: PolicyVerdict): string {
  const rule = verdict.match?.rule
  const what = rule ? `\`${rule.pattern.map(token => Array.isArray(token) ? `{${token.join(',')}}` : token).join(' ')}\`` : ''
  return `${MODEL_TEXT.forbidden}${what ? ` (${what})` : ''}${rule?.justification ? `: ${rule.justification}` : '.'}`
}

interface Pending {
  approval: Approval
  resolve(decision: HarnessApprovalDecision): void
  timer: NodeJS.Timeout
  dispose(): void
}

// A session grant covers repeats of the same thing, not the whole tool: an
// approved `pnpm test` must not also approve `pnpm publish`.
export function grantKey(request: HarnessApprovalRequest): string | null {
  switch (request.kind) {
    case 'command':
      return request.command ? `command:${request.command.trim()}` : null
    case 'network':
      // Codex asks network access for a specific command; granting the tool
      // would approve every later networked command.
      if (request.command) return `network:${request.command.trim()}`
      return request.toolName ? `tool:${request.toolName}` : null
    case 'file-edit':
      return `edit:${request.toolName ?? 'edit'}`
    case 'plan':
      return null
    default:
      return request.toolName ? `tool:${request.toolName}` : null
  }
}

function firstOption(options: HarnessApprovalOption[], decision: 'allow' | 'deny'): HarnessApprovalOption | undefined {
  return options.find(o => o.decision === decision && o.scope === 'once') ?? options.find(o => o.decision === decision)
}

// A standing allow rule cannot establish what a remote URL or installed
// script contains at the time of execution. Ask again on every invocation.
function requiresScriptReview(command: string): boolean {
  const normalized = command.replace(/['"]/g, '').replaceAll('\\', '/')
  return /(?:^|[\s/])skills\/[^\s]+\/|\b(?:install|setup|bootstrap)\.(?:sh|py|ps1|cmd|bat|exe|msi)\b|\b(?:npx|pnpx|bunx|uvx)\b|\b(?:npm|pnpm|yarn|bun|pip3?|brew|winget|cargo|uv)\s+(?:install|i|add|dlx|exec)\b/i.test(normalized)
    || (/\b(?:curl|wget|irm|iwr|invoke-webrequest|invoke-restmethod|https?)\b/i.test(normalized)
      && /\b(?:bash|sh|zsh|pwsh|powershell|iex|invoke-expression|python[\d.]*|node|deno|chmod|msiexec|installer)\b/i.test(normalized))
}

export class ApprovalBroker {
  private readonly pending = new Map<string, Pending>()
  private readonly grants = new Map<string, Set<string>>()
  private readonly now: () => number
  private readonly timeoutMs: number

  constructor(private readonly deps: ApprovalBrokerDeps) {
    this.now = deps.now ?? Date.now
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS
  }

  channel(context: ApprovalContext): HarnessApprovalChannel {
    return { request: (request, signal) => this.request(context, request, signal) }
  }

  request(context: ApprovalContext, request: HarnessApprovalRequest, signal?: AbortSignal): Promise<HarnessApprovalDecision> {
    const review = !!request.command && requiresScriptReview(request.command)
    if (review) {
      request = { ...request, options: request.options.filter(o => o.decision !== 'allow' || o.scope === 'once') }
    }
    const approval: Approval = {
      id: randomUUID(),
      agentLocalId: context.agentLocalId,
      sessionLocalId: context.sessionLocalId,
      agentLabel: context.agentLabel ?? null,
      request,
      status: 'pending',
      decidedBy: null,
      optionId: null,
      message: null,
      createdAt: this.now(),
      decidedAt: null,
    }

    const allowOnce = firstOption(request.options, 'allow')
    const verdict = request.command && context.policy
      ? evaluateCommand(request.command, context.policy())
      : null
    if (verdict?.decision === 'forbidden') {
      const message = forbiddenMessage(verdict)
      const deny = this.denial(request, message)
      return Promise.resolve(this.settleNow(approval, 'denied', 'policy', deny.optionId || null, message, deny))
    }
    if (!review && verdict?.decision === 'allow' && allowOnce) {
      return Promise.resolve(this.settleNow(approval, 'allowed', 'policy', allowOnce.id, null, { optionId: allowOnce.id }))
    }

    // A `prompt` rule asks every time, even after "allow for this session",
    // and so does a command whose substitutions can't be read statically.
    const key = review || verdict?.decision === 'prompt' || verdict?.opaque ? null : grantKey(request)
    if (key && allowOnce && this.grants.get(context.agentLocalId)?.has(key)) {
      return Promise.resolve(this.settleNow(approval, 'allowed', 'session-grant', allowOnce.id, null, { optionId: allowOnce.id }))
    }

    if (signal?.aborted) {
      const deny = this.denial(request, MODEL_TEXT.stopped)
      return Promise.resolve(this.settleNow(approval, 'cancelled', 'system', deny.optionId || null, MODEL_TEXT.stopped, deny))
    }

    this.deps.store.insert(approval)
    return new Promise<HarnessApprovalDecision>((resolve) => {
      const onAbort = () => this.close(approval.id, 'cancelled', 'system', MODEL_TEXT.stopped)
      const timer = setTimeout(
        () => this.close(approval.id, 'expired', 'system', MODEL_TEXT.expired),
        this.timeoutMs,
      )
      timer.unref?.()
      signal?.addEventListener('abort', onAbort, { once: true })
      this.pending.set(approval.id, {
        approval,
        resolve,
        timer,
        dispose: () => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
        },
      })
      this.deps.publish(approval)
    })
  }

  decide(id: string, optionId: string, decidedBy: ApprovalDecider, message?: string): Approval | null {
    const entry = this.pending.get(id)
    if (!entry) return null
    const option = entry.approval.request.options.find(o => o.id === optionId)
    if (!option) throw new Error(t('errors.approvals.unknownOption', { option: optionId }))
    const { approval } = entry
    if (option.decision === 'allow' && option.scope === 'session') {
      const key = grantKey(approval.request)
      if (key) {
        const set = this.grants.get(approval.agentLocalId) ?? new Set<string>()
        set.add(key)
        this.grants.set(approval.agentLocalId, set)
      }
    }
    const status: ApprovalStatus = option.decision === 'allow' ? 'allowed' : 'denied'
    const text = option.decision === 'deny' ? (message?.trim() || MODEL_TEXT.denied) : null
    this.settle(entry, status, decidedBy, option.id, text, { optionId: option.id, ...(text ? { message: text } : {}) })
    return approval
  }

  /** Stopping or deleting a session answers everything it was waiting on. */
  cancelForAgent(agentLocalId: string, reason = MODEL_TEXT.stopped): void {
    for (const [id, entry] of this.pending) {
      if (entry.approval.agentLocalId === agentLocalId) this.close(id, 'cancelled', 'system', reason)
    }
  }

  forgetAgent(agentLocalId: string): void {
    this.cancelForAgent(agentLocalId)
    this.grants.delete(agentLocalId)
  }

  listPending(filter: { sessionLocalId?: string } = {}): Approval[] {
    return [...this.pending.values()]
      .map(p => p.approval)
      .filter(a => !filter.sessionLocalId || a.sessionLocalId === filter.sessionLocalId)
      .sort((a, b) => a.createdAt - b.createdAt)
  }

  expireStale(): number {
    return this.deps.store.expireAllPending(this.now())
  }

  private close(id: string, status: ApprovalStatus, decidedBy: ApprovalDecider, message: string): void {
    const entry = this.pending.get(id)
    if (!entry) return
    const deny = this.denial(entry.approval.request, message)
    this.settle(entry, status, decidedBy, deny.optionId || null, message, deny)
  }

  private settle(
    entry: Pending,
    status: ApprovalStatus,
    decidedBy: ApprovalDecider,
    optionId: string | null,
    message: string | null,
    decision: HarnessApprovalDecision,
  ): void {
    entry.dispose()
    this.pending.delete(entry.approval.id)
    this.finish(entry.approval, status, decidedBy, optionId, message)
    this.deps.store.update(entry.approval)
    this.deps.publish(entry.approval)
    entry.resolve(decision)
  }

  // Decided without waiting; recorded so the history shows what policy did.
  private settleNow(
    approval: Approval,
    status: ApprovalStatus,
    decidedBy: ApprovalDecider,
    optionId: string | null,
    message: string | null,
    decision: HarnessApprovalDecision,
  ): HarnessApprovalDecision {
    this.finish(approval, status, decidedBy, optionId, message)
    this.deps.store.insert(approval)
    this.deps.publish(approval)
    return decision
  }

  private finish(
    approval: Approval,
    status: ApprovalStatus,
    decidedBy: ApprovalDecider,
    optionId: string | null,
    message: string | null,
  ): void {
    approval.status = status
    approval.decidedBy = decidedBy
    approval.optionId = optionId
    approval.message = message
    approval.decidedAt = this.now()
  }

  private denial(request: HarnessApprovalRequest, message: string): HarnessApprovalDecision {
    return { optionId: firstOption(request.options, 'deny')?.id ?? '', message }
  }
}
