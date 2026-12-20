import type { UnifiedSession } from '@/composables/useUnifiedSessions'

export type SessionNode = { type: 'session'; key: string; session: UnifiedSession }
export type GroupNode = { type: 'group'; key: string; sessions: UnifiedSession[] }

export function groupSidebarSessions(sessions: UnifiedSession[], enabled: boolean): (SessionNode | GroupNode)[] {
  const byId = new Map(sessions.map((session) => [session.localId, session]))
  const groups = new Map<string, UnifiedSession[]>()
  const rows: (SessionNode | GroupNode)[] = []
  for (const session of sessions) {
    const parent = enabled && session.parentSessionId ? byId.get(session.parentSessionId) : undefined
    const root = parent ?? session
    const group = groups.get(root.localId)
    if (!group) groups.set(root.localId, parent ? [root, session] : [root])
    else if (parent) group.push(session)
  }
  for (const [id, members] of groups) {
    rows.push(members.length === 1
      ? { type: 'session', key: `session:${id}`, session: members[0]! }
      : { type: 'group', key: `group:${id}`, sessions: members })
  }
  return rows
}
