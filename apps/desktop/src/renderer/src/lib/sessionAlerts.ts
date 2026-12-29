import type { LiveSessionStatus } from '@shared/ipc-contract'
import type { NotificationReason } from '@shared/notifications'

/**
 * One event reaches the window as several messages in no fixed order: a
 * question and its approval, or an error and the usage limit behind it. The
 * reason is chosen once they have all had time to arrive.
 */
export const ALERT_SETTLE_MS = 300

export interface AlertFacts {
  status: LiveSessionStatus
  finished: boolean
  failed: boolean
  limited: boolean
  asked: boolean
  /** An approval nobody was alerted about yet. */
  newApproval: boolean
  approvalPending: boolean
}

/** Same order as the Inbox. Null when the session went on by itself, or the owner already knows. */
export function alertReason(facts: AlertFacts): NotificationReason | null {
  if (facts.newApproval) return 'approval'
  if (facts.failed && facts.status === 'error') return facts.limited ? 'limit' : 'failed'
  // The alert about the approval covers the question it belongs to.
  if (facts.asked) return facts.approvalPending ? null : 'question'
  if (facts.finished && (facts.status === 'idle' || facts.status === 'completed')) return 'finished'
  return null
}

export interface AlertSession {
  status: LiveSessionStatus
  limited: boolean
  /** Agents of an agency are `blocked` while they wait for each other, not for the owner. */
  agency: boolean
  lastUserMessageAt: number | null
}

export interface SessionAlertDeps {
  session(id: string): AlertSession | null
  /** Ids of the approvals the session's runtime is waiting on. */
  listApprovals(id: string): Promise<string[]>
  deliver(id: string, reason: NotificationReason): void
}

type StatusSignal = 'finished' | 'failed' | 'blocked'

export function createSessionAlerts(deps: SessionAlertDeps) {
  const settling = new Map<string, Set<StatusSignal | 'question'>>()
  /** Pending approvals per session, with whether an alert named them. */
  const approvals = new Map<string, Map<string, boolean>>()
  const questions = new Map<string, Set<string>>()
  /** The user message whose turn already led to a question alert. */
  const askedAfter = new Map<string, number | null>()
  let approvalChanges = 0

  function signal(id: string, kind?: StatusSignal | 'question') {
    let signals = settling.get(id)
    if (!signals) {
      settling.set(id, signals = new Set())
      setTimeout(() => void settle(id), ALERT_SETTLE_MS)
    }
    if (kind) signals.add(kind)
  }

  // Approvals from before a reload or a lost connection sent this window no event.
  async function refreshApprovals(id: string) {
    let changes: number
    let listed: string[]
    do {
      changes = approvalChanges
      try { listed = await deps.listApprovals(id) } catch { return }
    } while (changes !== approvalChanges)
    const known = approvals.get(id)
    approvals.set(id, new Map(listed.map((approval) => [approval, known?.get(approval) ?? false])))
  }

  async function settle(id: string) {
    const signals = settling.get(id)
    settling.delete(id)
    if (!signals) return
    if (signals.has('blocked') || signals.has('question')) await refreshApprovals(id)
    const session = deps.session(id)
    if (!session) return
    const pending = approvals.get(id) ?? new Map<string, boolean>()
    const reason = alertReason({
      status: session.status,
      finished: signals.has('finished'),
      failed: signals.has('failed'),
      limited: session.limited,
      asked: signals.has('question') || (
        signals.has('blocked') && session.status === 'blocked' && !session.agency
        && !(askedAfter.has(id) && askedAfter.get(id) === session.lastUserMessageAt)
      ),
      newApproval: [...pending.values()].includes(false),
      approvalPending: pending.size > 0,
    })
    if (!reason) return
    for (const approval of pending.keys()) pending.set(approval, true)
    if (reason === 'question' || reason === 'approval') askedAfter.set(id, session.lastUserMessageAt)
    deps.deliver(id, reason)
  }

  return {
    status: (id: string, kind: StatusSignal) => signal(id, kind),
    /** `toolId` is the call that asks; the same call can be reported again as it progresses. */
    question(id: string, toolId: string) {
      const seen = questions.get(id) ?? new Set()
      if (seen.has(toolId)) return
      questions.set(id, seen.add(toolId))
      signal(id, 'question')
    },
    approval(id: string, approvalId: string, pending: boolean) {
      approvalChanges++
      const known = approvals.get(id) ?? new Map<string, boolean>()
      approvals.set(id, known)
      if (!pending) known.delete(approvalId)
      else if (!known.has(approvalId)) {
        known.set(approvalId, false)
        signal(id)
      }
    },
    forget(id: string) {
      for (const state of [settling, approvals, questions, askedAfter]) state.delete(id)
    },
  }
}
