import { describe, expect, it } from 'vitest'
import type { UnifiedSession } from '@/composables/useUnifiedSessions'
import { groupSidebarSessions } from './sidebarSessionGroups'

function session(localId: string, parentSessionId: string | null = null): UnifiedSession {
  return {
    localId, parentSessionId, title: localId, status: 'running', source: 'live',
    projectPath: '/project', projectName: 'project', projectColor: '',
    workItemKey: null, workItemTitle: null, initialPrompt: '', lastActivityAt: 0,
    lastUserMessageAt: null, model: null, branch: null, agencyName: null, messageCount: null, offline: false,
  }
}

describe('sidebar session grouping', () => {
  const parent = session('parent')
  const workers = ['ui', 'cancellation', 'permissions'].map(id => session(id, parent.localId))
  const unrelated = session('unrelated')

  it.each([
    ['parent first', [parent, ...workers]],
    ['active workers first', [...workers, parent]],
  ] as const)('shows one group containing the parent and three workers (%s)', (_label, sessions) => {
    expect(groupSidebarSessions([...sessions], true)).toEqual([
      { type: 'group', key: 'group:parent', sessions: [parent, ...workers] },
    ])
  })

  it('groups a two-hop assignment once under its originating session', () => {
    const relay = session('relay', parent.localId)
    const leaf = session('leaf', relay.localId)
    expect(groupSidebarSessions([leaf, parent, relay], true)).toEqual([
      { type: 'group', key: 'group:parent', sessions: [parent, leaf, relay] },
    ])
  })

  it('keeps unrelated chats separate and orders a group by its most recent member', () => {
    expect(groupSidebarSessions([workers[0]!, unrelated, parent, ...workers.slice(1)], true)).toEqual([
      { type: 'group', key: 'group:parent', sessions: [parent, ...workers] },
      { type: 'session', key: 'session:unrelated', session: unrelated },
    ])
  })

  it('keeps every session separate when orchestration is disabled', () => {
    const sessions = [...workers, parent]
    expect(groupSidebarSessions(sessions, false)).toEqual(sessions.map(session => ({
      type: 'session', key: `session:${session.localId}`, session,
    })))
  })

  it('shows an orphan worker separately, then groups it when its parent loads', () => {
    const worker = workers[0]!
    expect(groupSidebarSessions([worker], true)).toEqual([
      { type: 'session', key: 'session:ui', session: worker },
    ])
    expect(groupSidebarSessions([worker, parent], true)).toEqual([
      { type: 'group', key: 'group:parent', sessions: [parent, worker] },
    ])
  })

  it('keeps independent worker families in separate groups', () => {
    const secondParent = session('second-parent')
    const secondWorker = session('second-worker', secondParent.localId)
    expect(groupSidebarSessions([workers[0]!, secondWorker, parent, secondParent], true)).toEqual([
      { type: 'group', key: 'group:parent', sessions: [parent, workers[0]!] },
      { type: 'group', key: 'group:second-parent', sessions: [secondParent, secondWorker] },
    ])
  })

  it('returns no rows for an empty list', () => {
    expect(groupSidebarSessions([], true)).toEqual([])
  })
})
