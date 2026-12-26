import { describe, expect, it } from 'vitest'
import { EventLog, type EventLogState, type EventLogStore, type LoggedEvent } from './event-log'

const sync = (flush: () => void) => flush()
const event = (seq: number, topic = 'session.event', payload: unknown = { seq }): LoggedEvent => ({ seq, at: seq, topic, payload })

class MemoryStore implements EventLogStore {
  rows: LoggedEvent[] = []
  state: EventLogState = { lastSeq: 0, prunedThrough: 0 }
  load(limit: number) { return { events: this.rows.slice(-limit), state: { ...this.state } } }
  persist(events: LoggedEvent[], state: EventLogState) {
    this.rows.push(...events)
    this.rows = this.rows.filter((row) => row.seq > state.prunedThrough)
    this.state = { ...state }
  }
}

describe('EventLog', () => {
  it('replays only events after since, filtered by topic', () => {
    const log = new EventLog({ capacity: 10, schedule: sync })
    log.record(event(1, 'session.event'))
    log.record(event(2, 'approvals.changed'))
    log.record(event(3, 'session.status'))
    expect(log.replay(1)).toEqual({ kind: 'events', events: [event(2, 'approvals.changed'), event(3, 'session.status')] })
    expect(log.replay(0, ['session.*'])).toEqual({ kind: 'events', events: [event(1, 'session.event'), event(3, 'session.status')] })
    expect(log.replay(3)).toEqual({ kind: 'events', events: [] })
  })

  it('asks for a snapshot when the gap is older than the buffer', () => {
    const log = new EventLog({ capacity: 3, schedule: sync })
    for (let seq = 1; seq <= 5; seq++) log.record(event(seq))
    expect(log.prunedThrough).toBe(2)
    expect(log.replay(1)).toEqual({ kind: 'snapshot-required', reason: 'gap' })
    expect(log.replay(2)).toMatchObject({ kind: 'events', events: [event(3), event(4), event(5)] })
  })

  it('asks for a snapshot for a seq this runtime never issued', () => {
    const log = new EventLog({ capacity: 3, schedule: sync })
    log.record(event(1))
    expect(log.replay(7)).toEqual({ kind: 'snapshot-required', reason: 'unknown-seq' })
    expect(log.replay(-1)).toEqual({ kind: 'snapshot-required', reason: 'unknown-seq' })
  })

  it('advances seq for transient topics without holding them', () => {
    const log = new EventLog({ capacity: 3, schedule: sync, isTransient: (topic) => topic === 'terminal.data' })
    log.record(event(1))
    log.record(event(2, 'terminal.data'))
    log.record(event(3))
    expect(log.lastSeq).toBe(3)
    expect(log.size).toBe(2)
    expect(log.replay(0)).toEqual({ kind: 'events', events: [event(1), event(3)] })
  })

  it('rejects out-of-order seqs', () => {
    const log = new EventLog({ capacity: 3, schedule: sync })
    log.record(event(2))
    expect(() => log.record(event(2))).toThrow(RangeError)
  })

  it('survives a restart through its store, bounded to capacity', () => {
    const store = new MemoryStore()
    const first = new EventLog({ capacity: 3, store, schedule: sync })
    for (let seq = 1; seq <= 5; seq++) first.record(event(seq))
    expect(store.rows.map((row) => row.seq)).toEqual([3, 4, 5])

    const second = new EventLog({ capacity: 3, store, schedule: sync })
    expect(second.lastSeq).toBe(5)
    expect(second.replay(3)).toEqual({ kind: 'events', events: [event(4), event(5)] })
    expect(second.replay(1)).toEqual({ kind: 'snapshot-required', reason: 'gap' })
    second.record(event(6))
    expect(store.state).toEqual({ lastSeq: 6, prunedThrough: 3 })
  })

  it('batches writes until the scheduled flush', () => {
    const store = new MemoryStore()
    let flush: (() => void) | null = null
    const log = new EventLog({ capacity: 10, store, schedule: (run) => { flush = run } })
    log.record(event(1))
    log.record(event(2))
    expect(store.rows).toEqual([])
    flush!()
    expect(store.rows.map((row) => row.seq)).toEqual([1, 2])
  })
})
