import type { UnifiedSession } from '@/composables/useUnifiedSessions'
import type { Approval, UsageLimitHold } from '@shared/ipc-contract'

export interface AttentionItem {
  id: string
  section: 'attention' | 'review' | 'completed'
  sessionId: string
  title: string
  project: string
  reason: 'pullRequest' | 'approval' | 'blocked' | 'error' | 'limit' | 'review' | 'completed'
  detail: string
  updatedAt: number
  approvals: Approval[]
  offline: boolean
}

/** What the Inbox shows as waiting for the user; the Dock and taskbar badge is the same number. */
export function attentionCount(items: AttentionItem[], gates: readonly unknown[]): number {
  return items.filter(item => item.section === 'attention').length + gates.length
}

const order = { attention: 0, review: 1, completed: 2 }

export function attentionItems(
  sessions: UnifiedSession[],
  pending: Approval[],
  holds: UsageLimitHold[],
  dismissed: ReadonlyMap<string, number>,
  pullRequests: ReadonlyMap<string, string> = new Map(),
): AttentionItem[] {
  const bySession = new Map<string, Approval[]>()
  for (const approval of pending) {
    if (approval.status !== 'pending') continue
    const list = bySession.get(approval.sessionLocalId) ?? []
    list.push(approval)
    bySession.set(approval.sessionLocalId, list)
  }
  const limited = new Set(holds.map(hold => hold.sessionId))
  const titles = new Map(sessions.map(s => [s.localId, s.title]))
  const result: AttentionItem[] = []
  for (const session of sessions) {
    if (session.source === 'historical') continue
    const { localId, status, lastActivityAt, attentionRoles } = session
    const approvals = bySession.get(localId) ?? []
    // The first prompt of a newly promoted draft has no lastUserMessageAt yet.
    const hasReply = session.currentTurnEndedAt != null ||
      (session.lastUserMessageAt != null && lastActivityAt > session.lastUserMessageAt)
    let reason: AttentionItem['reason']
    if (approvals.length) reason = 'approval'
    else if (limited.has(localId)) reason = 'limit'
    else if (status === 'error') reason = 'error'
    else if (status === 'blocked' || session.awaitsAnswer || attentionRoles?.length) reason = 'blocked'
    else if (pullRequests.has(localId)) reason = 'pullRequest'
    else if (status === 'completed') reason = 'completed'
    else if (status === 'idle' && hasReply) reason = 'review'
    else continue

    const section = reason === 'review' || reason === 'completed' ? reason : 'attention'
    const id = section + ':' + localId
    const timestamp = section === 'attention' ? lastActivityAt : session.currentTurnEndedAt ?? lastActivityAt
    if (section !== 'attention' && (dismissed.get(id) ?? -1) >= timestamp) continue
    const lead = session.parentSessionId && titles.get(session.parentSessionId)
    const roles = new Set([...(attentionRoles ?? []), ...approvals.map(a => a.agentLabel)])
    roles.delete(localId)
    result.push({
      id, section, sessionId: localId, reason, approvals, offline: session.offline === true,
      title: session.title,
      project: session.projectName,
      detail: [pullRequests.get(localId), lead, ...roles, session.workItemKey].filter(Boolean).join(' · '),
      updatedAt: approvals.reduce((at, a) => Math.max(at, a.createdAt), timestamp),
    })
  }
  return result.sort((a, b) => order[a.section] - order[b.section] || b.updatedAt - a.updatedAt)
}
