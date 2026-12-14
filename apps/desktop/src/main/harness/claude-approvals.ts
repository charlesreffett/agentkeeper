import path from 'node:path'
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type {
  HarnessApprovalChannel,
  HarnessApprovalDecision,
  HarnessApprovalOption,
  HarnessApprovalRequest,
} from '@agentkeeper/core'
import { t } from '../translate'

export const APPROVAL_SERVER = 'agentkeeper-approvals'
export const APPROVAL_TOOL = 'approval_prompt'
export const APPROVAL_TOOL_NAME = `mcp__${APPROVAL_SERVER}__${APPROVAL_TOOL}`

// Modes in which the CLI never asks: full access answers yes, dontAsk answers
// no to anything not pre-approved. Every other mode can reach the tool.
const SILENT_MODES = new Set(['bypassPermissions', 'dontAsk'])

export function claudeModeAsks(mode: string | undefined): boolean {
  return !!mode && !SILENT_MODES.has(mode)
}

// Claude Code tool names.
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']) // i18n-ignore: tool ids

const allowOnce = (): HarnessApprovalOption => ({ id: 'allow', label: t('harness.approval.allowOnce'), decision: 'allow', scope: 'once' })
const allowSession = (): HarnessApprovalOption => ({ id: 'allow-session', label: t('harness.approval.allowSession'), decision: 'allow', scope: 'session' })
const deny = (): HarnessApprovalOption => ({ id: 'deny', label: t('harness.approval.deny'), decision: 'deny', scope: 'once' })
const standardOptions = () => [allowOnce(), allowSession(), deny()]

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function prefixed(text: string, mark: '-' | '+'): string[] {
  return text === '' ? [] : text.split('\n').map(line => `${mark}${line}`)
}

export function textDiff(file: string, before: string | undefined, after: string): string {
  return [`--- ${file}`, `+++ ${file}`, '@@', ...prefixed(before ?? '', '-'), ...prefixed(after, '+')].join('\n')
}

// A display diff for the card, not a patch: the CLI applies the edit itself.
export function editPreview(toolName: string, input: Record<string, unknown>): string | undefined {
  const file = str(input.file_path) ?? str(input.notebook_path) ?? ''
  const header = [`--- ${file}`, `+++ ${file}`]
  if (toolName === 'Write') {
    const content = str(input.content)
    return content === undefined ? undefined : [...header, '@@ new content @@' /* i18n-ignore: diff marker */, ...prefixed(content, '+')].join('\n')
  }
  if (toolName === 'Edit') {
    const before = str(input.old_string)
    const after = str(input.new_string)
    if (before === undefined || after === undefined) return undefined
    return [...header, '@@', ...prefixed(before, '-'), ...prefixed(after, '+')].join('\n')
  }
  if (toolName === 'MultiEdit' && Array.isArray(input.edits)) {
    const hunks = (input.edits as Array<Record<string, unknown>>).flatMap(edit => [
      '@@',
      ...prefixed(str(edit.old_string) ?? '', '-'),
      ...prefixed(str(edit.new_string) ?? '', '+'),
    ])
    return [...header, ...hunks].join('\n')
  }
  if (toolName === 'NotebookEdit') {
    const source = str(input.new_source)
    return source === undefined ? undefined : [...header, '@@ cell @@' /* i18n-ignore: diff marker */, ...prefixed(source, '+')].join('\n')
  }
  return undefined
}

export function toApprovalRequest(
  toolName: string,
  input: Record<string, unknown>,
  toolUseId: string,
  cwd: string,
  subagent?: { id?: string; label: string },
): HarnessApprovalRequest {
  const base = { id: toolUseId, toolName, input, cwd, ...(subagent ? { subagent } : {}) }
  if (toolName === 'Bash') {
    const command = str(input.command) ?? ''
    return {
      ...base,
      kind: 'command',
      title: str(input.description) ?? command,
      command,
      options: standardOptions(),
    }
  }
  if (EDIT_TOOLS.has(toolName)) {
    const filePath = str(input.file_path) ?? str(input.notebook_path)
    const shown = filePath ? path.relative(cwd, filePath) || filePath : toolName
    const diff = editPreview(toolName, input)
    return {
      ...base,
      kind: 'file-edit',
      title: `${toolName} ${shown}`,
      ...(filePath ? { filePath } : {}),
      ...(diff ? { diff } : {}),
      options: standardOptions(),
    }
  }
  if (toolName === 'ExitPlanMode') {
    return {
      ...base,
      kind: 'plan',
      title: t('harness.approval.approvePlan'),
      ...(str(input.plan) ? { plan: str(input.plan) } : {}),
      options: [
        { id: 'allow', label: t('harness.approval.approvePlan'), decision: 'allow', scope: 'once' },
        { id: 'deny', label: t('harness.approval.keepPlanning'), decision: 'deny', scope: 'once' },
      ],
    }
  }
  return {
    ...base,
    kind: toolName === 'WebFetch' || toolName === 'WebSearch' ? 'network' : 'tool',
    title: toolName,
    options: standardOptions(),
  }
}

/** The CLI reads the tool's text as a JSON PermissionResult. */
export function toPermissionResult(
  request: HarnessApprovalRequest,
  decision: HarnessApprovalDecision,
): { behavior: 'allow'; updatedInput: Record<string, unknown> } | { behavior: 'deny'; message: string } {
  const option = request.options.find(o => o.id === decision.optionId)
  if (option?.decision === 'allow') {
    return { behavior: 'allow', updatedInput: decision.updatedInput ?? request.input ?? {} }
  }
  return { behavior: 'deny', message: decision.message || 'The user denied this action.' } // i18n-ignore: model-facing
}

/** Tracks which subagent issued each tool call, from the session's own stream.
 *  The CLI's approval call carries only the tool_use_id. */
export class SubagentTracker {
  private readonly parents = new Map<string, string | null>()
  private readonly agents = new Map<string, string>()
  private readonly waiters = new Map<string, Array<() => void>>()

  observe(message: unknown): void {
    const m = message as { type?: string; parent_tool_use_id?: string | null; message?: { content?: unknown } }
    if (m.type !== 'assistant' || !Array.isArray(m.message?.content)) return
    for (const block of m.message.content as Array<Record<string, unknown>>) {
      if (block.type !== 'tool_use' || typeof block.id !== 'string') continue
      this.parents.set(block.id, m.parent_tool_use_id ?? null)
      if (block.name === 'Agent' || block.name === 'Task') {
        const input = (block.input ?? {}) as Record<string, unknown>
        const label = str(input.description) ?? str(input.subagent_type) ?? 'subagent'
        this.agents.set(block.id, label)
      }
      for (const wake of this.waiters.get(block.id) ?? []) wake()
      this.waiters.delete(block.id)
    }
  }

  async subagentFor(toolUseId: string, waitMs = 250): Promise<{ id?: string; label: string } | undefined> {
    if (!this.parents.has(toolUseId)) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, waitMs)
        const list = this.waiters.get(toolUseId) ?? []
        list.push(() => { clearTimeout(timer); resolve() })
        this.waiters.set(toolUseId, list)
      })
      this.waiters.delete(toolUseId)
    }
    const parent = this.parents.get(toolUseId)
    if (!parent) return undefined
    return { id: parent, label: this.agents.get(parent) ?? 'subagent' }
  }
}

export function createClaudeApprovalServer(
  channel: HarnessApprovalChannel,
  cwd: string,
  tracker: SubagentTracker,
): ReturnType<typeof createSdkMcpServer> {
  const approve = tool(
    APPROVAL_TOOL,
    'Internal: answers Claude Code permission prompts.', // i18n-ignore: hidden tool description
    { tool_name: z.string(), input: z.record(z.string(), z.unknown()), tool_use_id: z.string().optional() },
    async (args, extra) => {
      const toolUseId = args.tool_use_id ?? `${args.tool_name}-${Date.now()}`
      const subagent = args.tool_use_id ? await tracker.subagentFor(args.tool_use_id) : undefined
      const request = toApprovalRequest(args.tool_name, args.input, toolUseId, cwd, subagent)
      const decision = await channel.request(request, (extra as { signal?: AbortSignal } | undefined)?.signal)
      return { content: [{ type: 'text' as const, text: JSON.stringify(toPermissionResult(request, decision)) }] }
    },
  )
  return createSdkMcpServer({ name: APPROVAL_SERVER, version: '1.0.0', tools: [approve] })
}

// Claude Code honors `Bash(prefix:*)` deny rules even under bypassPermissions
// (see docs/spikes/approvals.md).
export function claudeDenyRules(forbidden: string[][] | undefined): string[] {
  return (forbidden ?? [])
    .map(tokens => tokens.map(token => /[\s"'\\]/.test(token) ? JSON.stringify(token) : token).join(' '))
    .filter(Boolean)
    .map(prefix => `Bash(${prefix}:*)`)
}
