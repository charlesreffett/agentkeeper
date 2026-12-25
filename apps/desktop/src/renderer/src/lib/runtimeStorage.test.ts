import { describe, expect, it } from 'vitest'
import { migrateRuntimeStorage } from './runtimeStorage'

const EXPANDED = 'agentkeeper:sessions-sidebar:expanded-projects'
const DISMISSED = 'agentkeeper.inbox.dismissed.v1'
const RAILS = 'agentkeeper.ui.rails'
const PULL_REQUESTS = 'agentkeeper.sessionPullRequests.v1'

function storage(initial: Record<string, unknown>) {
  const values = new Map(Object.entries(initial).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]))
  return {
    values,
    get length() { return values.size },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    json: (key: string) => JSON.parse(values.get(key)!) as unknown,
  }
}

describe('view state saved before there were several runtimes', () => {
  it('keeps each entry for this computer and for the saved server', () => {
    const store = storage({
      'scope.planner': '/w/app', 'scope.roles': 'global', 'scope.skills': 'all',
      [EXPANDED]: ['project:/w/app', 'general'],
      [DISMISSED]: [['review:s1', 5]],
      [PULL_REQUESTS]: { s1: { number: 3 } },
      unrelated: 'x',
    })
    migrateRuntimeStorage(store, ['local', 'rt-aaaaaaaa'])
    expect(store.getItem('scope.planner')).toBe('local~/w/app')
    expect(store.getItem('scope.roles')).toBe('local~')
    expect(store.getItem('scope.skills')).toBe('all')
    expect(store.json(EXPANDED)).toEqual(['project:local~/w/app', 'project:rt-aaaaaaaa~/w/app', 'general'])
    expect(store.json(DISMISSED)).toEqual([['review:local~s1', 5], ['review:rt-aaaaaaaa~s1', 5]])
    expect(store.json(PULL_REQUESTS)).toEqual({ 'local~s1': { number: 3 }, 'rt-aaaaaaaa~s1': { number: 3 } })
    expect(store.getItem('unrelated')).toBe('x')
  })

  it('rewrites the agents that open tabs name, everywhere the tab id is used', () => {
    const store = storage({
      [RAILS]: [['s1', {
        opened: [{ id: 'agent:a1', kind: 'agent', agentLocalId: 'a1' }, { id: 'files', kind: 'files' }],
        active: 'agent:a1', regions: { 'agent:a1': 'main' }, diffSource: { kind: 'agent', agent: 'a1' },
      }]],
    })
    migrateRuntimeStorage(store, ['local'])
    expect(store.json(RAILS)).toEqual([['local~s1', {
      opened: [{ id: 'agent:local~a1', kind: 'agent', agentLocalId: 'local~a1' }, { id: 'files', kind: 'files' }],
      active: 'agent:local~a1', regions: { 'agent:local~a1': 'main' }, diffSource: { kind: 'agent', agent: 'local~a1' },
    }]])
  })

  it('runs once and survives damaged values', () => {
    const store = storage({ [EXPANDED]: '{', [DISMISSED]: [null, ['bad', 1]], 'scope.roles': '/w/app' })
    migrateRuntimeStorage(store, [])
    expect(store.json(DISMISSED)).toEqual([])
    const after = new Map(store.values)
    migrateRuntimeStorage(store, ['local', 'rt-aaaaaaaa'])
    expect(store.values).toEqual(after)
  })
})
