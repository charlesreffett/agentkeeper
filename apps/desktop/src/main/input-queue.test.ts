import { describe, expect, it } from 'vitest'
import { InputQueueStore, type PersistedQueueEntry, type QueuePersistence } from './input-queue'

function memory(initial: PersistedQueueEntry[] = []): QueuePersistence & { rows: Map<string, PersistedQueueEntry> } {
  const rows = new Map(initial.map((row) => [row.id, { ...row }]))
  return {
    rows,
    loadAll: () => [...rows.values()],
    insert: (row) => { rows.set(row.id, { ...row }) },
    updateText: (id, text) => { const row = rows.get(id); if (row) row.text = text },
    updatePosition: (id, position) => { const row = rows.get(id); if (row) row.position = position },
    updateMaxAccess: (id, maxAccess) => { const row = rows.get(id); if (row) row.maxAccess = maxAccess },
    delete: (id) => { rows.delete(id) },
  }
}

const base = { agentLocalId: 'agent', sessionLocalId: 'session' }

describe('InputQueueStore', () => {
  it('lists per agent in push order and persists every change', () => {
    const persistence = memory()
    const changes: string[] = []
    const store = new InputQueueStore(persistence, (agent) => changes.push(agent))
    const a = store.add({ ...base, text: 'a', state: 'pending' })
    const b = store.add({ ...base, text: 'b', state: 'pending' })
    store.add({ agentLocalId: 'other', sessionLocalId: 'session', text: 'c', state: 'pending' })

    expect(store.listForAgent('agent').map((e) => e.text)).toEqual(['a', 'b'])
    expect(store.listForSession('session').map((e) => e.text)).toEqual(['a', 'b', 'c'])
    store.setText(b.id, 'b2')
    store.remove(a.id)
    expect([...persistence.rows.values()].map((r) => r.text)).toEqual(['b2', 'c'])
    expect(changes).toHaveLength(5)
  })

  it('holds pending entries and finds them by delivery id', () => {
    const store = new InputQueueStore(memory())
    const entry = store.add({ ...base, text: 'x', state: 'pending' })
    store.markPending(entry.id, { type: 'user', message: { role: 'user', content: 'x' }, uuid: entry.deliveryId })
    expect(store.findByDelivery('agent', entry.id)).toBe(entry)
    expect(store.findByDelivery('other', entry.id)).toBeUndefined()
    expect(store.hasPending('agent')).toBe(true)

    store.holdAll('agent')
    expect(entry.state).toBe('held')
    expect(entry.message).toBeNull()
    expect(store.hasPending('agent')).toBe(false)
  })

  it('promotes an entry and persists the new order', () => {
    const persistence = memory()
    const store = new InputQueueStore(persistence)
    const first = store.add({ ...base, text: 'first', state: 'pending' })
    store.add({ agentLocalId: 'other', sessionLocalId: 'session', text: 'other', state: 'pending' })
    const second = store.add({ ...base, text: 'second', state: 'pending' })

    store.promote(second.id)

    expect(store.listForAgent('agent').map((entry) => entry.text)).toEqual(['second', 'first'])
    expect([...persistence.rows.values()].sort((a, b) => a.position - b.position).map((entry) => entry.text))
      .toEqual(['second', 'other', 'first'])
  })

  it('reloads persisted rows as held after a restart and keeps ordering', () => {
    const persistence = memory([
      { ...base, id: 'later', text: 'later', attachments: [], createdAt: 2, position: 7, maxAccess: 'ask' },
      { ...base, id: 'earlier', text: 'earlier', attachments: [], createdAt: 1, position: 3, maxAccess: null },
    ])
    const store = new InputQueueStore(persistence)
    expect(store.listForAgent('agent').map((e) => [e.id, e.state])).toEqual([['earlier', 'held'], ['later', 'held']])
    expect(store.get('later')?.maxAccess).toBe('ask')
    const added = store.add({ ...base, text: 'new', state: 'pending' })
    expect(added.position).toBe(8)
  })

  it('forgets a deleted session', () => {
    const store = new InputQueueStore(memory())
    store.add({ ...base, text: 'x', state: 'held' })
    store.forgetSession('session')
    expect(store.listForSession('session')).toEqual([])
  })
})
