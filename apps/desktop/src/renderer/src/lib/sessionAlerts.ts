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
  /** The agent waits for an answer now. */
  asked: boolean
  /** A question whose tool returned at once, with no answer or alert since. */
  unanswered: boolean
  /** What an approval nobody was alerted about yet asks for. */
  newApproval: NotificationReason | null
  approvalPending: boolean
}

const ended = (status: LiveSessionStatus) => status === 'idle' || status === 'completed'

/** Same order as the Inbox. Null when the session went on by itself, or the owner already knows. */
export function alertReason(facts: AlertFacts): NotificationReason | null {
  if (facts.newApproval) return facts.newApproval
  if (facts.failed && facts.status === 'error') return facts.limited ? 'limit' : 'failed'
  // The alert about the approval covers the question it belongs to.
  if (facts.asked) return facts.approvalPending ? null : 'question'
  if (facts.finished && ended(facts.status)) return facts.unanswered ? 'question' : 'finished'
  return null
}

export interface AlertSession {
  status: LiveSessionStatus
  limited: boolean
  /** Agents of an agency are `blocked` while they wait for each other, not for the owner. */
  agency: boolean
  lastUserMessageAt: number | null
}

export interface AlertApproval {
  id: string
  /** The question tool call this approval is for. */
  questionId: string | null
}

export interface SessionAlertDeps {
  session(id: string): AlertSession | null
  /** The approvals the session's runtime is waiting on. */
  listApprovals(id: string): Promise<AlertApproval[]>
  /** The agent stopped for an answer to its question, or no longer does. */
  waiting(id: string, on: boolean): void
  deliver(id: string, reason: NotificationReason): void
}

type StatusSignal = 'finished' | 'failed' | 'blocked'

/** `open` has no result yet, `returned` has one, `done` was alerted or is over. */
type QuestionState = 'open' | 'returned' | 'waiting' | 'done'

export function createSessionAlerts(deps: SessionAlertDeps) {
  const settling = new Map<string, Set<StatusSignal | 'question'>>()
  /** Pending approvals per session. */
  const approvals = new Map<string, Map<string, { alerted: boolean; questionId: string | null }>>()
  /** Question calls since the last user message. */
  const questions = new Map<string, { after: number | null; calls: Map<string, QuestionState> }>()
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
    let listed: AlertApproval[]
    do {
      changes = approvalChanges
      try { listed = await deps.listApprovals(id) } catch { return }
    } while (changes !== approvalChanges)
    const known = approvals.get(id)
    approvals.set(id, new Map(listed.map((approval) => [approval.id, { questionId: approval.questionId, alerted: known?.get(approval.id)?.alerted ?? false }])))
  }

  /** Calls the user has not replied to since. */
  function callsOf(id: string): Map<string, QuestionState> {
    const asked = questions.get(id)
    const after = deps.session(id)?.lastUserMessageAt ?? null
    if (asked && asked.after === after) return asked.calls
    release(id)
    const calls = new Map<string, QuestionState>()
    questions.set(id, { after, calls })
    return calls
  }

  function release(id: string) {
    const calls = questions.get(id)?.calls
    let waited = false
    for (const [call, state] of calls ?? []) {
      if (state !== 'waiting') continue
      calls!.set(call, 'done')
      waited = true
    }
    if (waited) deps.waiting(id, false)
  }

  async function settle(id: string) {
    const signals = settling.get(id)
    settling.delete(id)
    if (!signals) return
    if (signals.has('blocked') || signals.has('question') || approvals.get(id)?.size) await refreshApprovals(id)
    const session = deps.session(id)
    if (!session) return
    const pending = [...approvals.get(id)?.values() ?? []]
    const calls = callsOf(id)
    const states = [...calls.values()]
    for (const approval of pending) {
      const state = approval.questionId && calls.get(approval.questionId)
      if (state === 'waiting' || state === 'done') approval.alerted = true
    }
    const unseen = pending.filter((approval) => !approval.alerted)
    const reason = alertReason({
      status: session.status,
      finished: signals.has('finished'),
      failed: signals.has('failed'),
      limited: session.limited,
      asked: (states.includes('open') && !ended(session.status)) || (
        signals.has('blocked') && session.status === 'blocked' && !session.agency
        && !(askedAfter.has(id) && askedAfter.get(id) === session.lastUserMessageAt)
      ),
      unanswered: states.includes('open') || states.includes('returned'),
      newApproval: !unseen.length ? null : unseen.every((approval) => approval.questionId) ? 'question' : 'approval',
      approvalPending: pending.length > 0,
    })
    if (!reason) return
    for (const approval of pending) {
      approval.alerted = true
      if (approval.questionId) calls.set(approval.questionId, 'done')
    }
    const waits = reason === 'question' && !pending.length && !ended(session.status) && states.includes('open')
    for (const [call, state] of calls) {
      if (state === 'open') calls.set(call, waits ? 'waiting' : 'done')
      else if (state === 'returned' && (signals.has('finished') || signals.has('failed'))) calls.set(call, 'done')
    }
    if (waits) deps.waiting(id, true)
    if (reason === 'question' || reason === 'approval') askedAfter.set(id, session.lastUserMessageAt)
    deps.deliver(id, reason)
  }

  return {
    status: (id: string, kind: StatusSignal) => signal(id, kind),
    /** `toolId` is the call that asks; the same call can be reported again as it progresses. */
    question(id: string, toolId: string) {
      const calls = callsOf(id)
      if (calls.has(toolId)) return
      calls.set(toolId, 'open')
      signal(id, 'question')
    },
    /** A tool call has its result. */
    returned(id: string, toolId: string) {
      const calls = callsOf(id)
      const state = calls.get(toolId)
      if (state === 'open') calls.set(toolId, 'returned')
      else if (state === 'waiting') release(id)
    },
    /** The turn is over, so nothing waits any more. */
    release,
    /** The user wrote something, here or on another device. */
    replied(id: string) {
      release(id)
      questions.delete(id)
    },
    approval(id: string, approvalId: string, pending: boolean) {
      approvalChanges++
      const known = approvals.get(id) ?? new Map<string, { alerted: boolean; questionId: string | null }>()
      approvals.set(id, known)
      if (!pending) known.delete(approvalId)
      else if (!known.has(approvalId)) {
        known.set(approvalId, { alerted: false, questionId: null })
        signal(id)
      }
    },
    forget(id: string) {
      for (const state of [settling, approvals, questions, askedAfter]) state.delete(id)
    },
  }
}
