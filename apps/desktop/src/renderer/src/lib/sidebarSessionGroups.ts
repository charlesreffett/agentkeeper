import type { UnifiedSession } from '@/composables/useUnifiedSessions'

export type SessionNode = { type: 'session'; key: string; session: UnifiedSession }
export type GroupNode = { type: 'group'; key: string; sessions: UnifiedSession[] }

export function rootSession(session: UnifiedSession, byId: Map<string, UnifiedSession>): UnifiedSession {
  const parent = session.parentSessionId && byId.get(session.parentSessionId)
  if (!parent) return session
  return (parent.parentSessionId && byId.get(parent.parentSessionId)) || parent
}

export function groupSidebarSessions(sessions: UnifiedSession[], enabled: boolean): (SessionNode | GroupNode)[] {
  const byId = new Map(sessions.map((session) => [session.localId, session]))
  const groups = new Map<string, UnifiedSession[]>()
  const rows: (SessionNode | GroupNode)[] = []
  for (const session of sessions) {
    const root = enabled ? rootSession(session, byId) : session
    const group = groups.get(root.localId) ?? [root]
    if (session !== root) group.push(session)
    groups.set(root.localId, group)
  }
  for (const [id, members] of groups) {
    rows.push(members.length === 1
      ? { type: 'session', key: `session:${id}`, session: members[0]! }
      : { type: 'group', key: `group:${id}`, sessions: members })
  }
  return rows
}
