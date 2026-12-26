import { matchesTopic } from './topics'

export interface LoggedEvent<T = unknown> {
  seq: number
  at: number
  topic: string
  payload: T
}

export interface EventLogState {
  lastSeq: number
  /** Highest seq no longer held; a client behind it needs a snapshot. */
  prunedThrough: number
}

/** Durable backing for the ring buffer, so replay survives a runtime restart. */
export interface EventLogStore {
  load(limit: number): { events: LoggedEvent[]; state: EventLogState }
  persist(events: LoggedEvent[], state: EventLogState): void
}

export type ReplayResult =
  | { kind: 'events'; events: LoggedEvent[] }
  | { kind: 'snapshot-required'; reason: 'gap' | 'unknown-seq' }

export interface EventLogOptions {
  capacity: number
  store?: EventLogStore
  /**
   * Live-only topics, such as terminal output, which carries its own
   * scrollback. They still advance seq, but are never replayed.
   */
  isTransient?: (topic: string) => boolean
  /** Coalesces writes; the default flushes on the next macrotask. */
  schedule?: (flush: () => void) => void
}

export const DEFAULT_EVENT_LOG_CAPACITY = 5000

export class EventLog {
  private readonly ring: LoggedEvent[] = []
  private head = 0
  private state: EventLogState = { lastSeq: 0, prunedThrough: 0 }
  private unflushed: LoggedEvent[] = []
  private flushScheduled = false
  private readonly capacity: number

  constructor(private readonly options: EventLogOptions) {
    if (!Number.isInteger(options.capacity) || options.capacity < 1) throw new RangeError('Event log capacity must be a positive integer')
    this.capacity = options.capacity
    if (options.store) {
      const loaded = options.store.load(this.capacity)
      this.state = { ...loaded.state }
      for (const event of loaded.events) this.ring.push(event)
      if (this.ring.length) this.state.lastSeq = Math.max(this.state.lastSeq, this.ring[this.ring.length - 1]!.seq)
    }
  }

  get lastSeq(): number {
    return this.state.lastSeq
  }

  get prunedThrough(): number {
    return this.state.prunedThrough
  }

  get size(): number {
    return this.ring.length - this.head
  }

  record(event: LoggedEvent): void {
    if (event.seq <= this.state.lastSeq) throw new RangeError(`Event seq ${event.seq} is not after ${this.state.lastSeq}`)
    this.state.lastSeq = event.seq
    if (!this.options.isTransient?.(event.topic)) {
      this.ring.push(event)
      this.unflushed.push(event)
      while (this.size > this.capacity) {
        this.state.prunedThrough = this.ring[this.head]!.seq
        this.head++
      }
      // Compact occasionally instead of shifting on every event.
      if (this.head > this.capacity) {
        this.ring.splice(0, this.head)
        this.head = 0
      }
    }
    this.scheduleFlush()
  }

  replay(since: number, topics: readonly string[] = ['*']): ReplayResult {
    if (!Number.isInteger(since) || since < 0 || since > this.state.lastSeq) return { kind: 'snapshot-required', reason: 'unknown-seq' }
    if (since < this.state.prunedThrough) return { kind: 'snapshot-required', reason: 'gap' }
    const events: LoggedEvent[] = []
    for (let index = this.head; index < this.ring.length; index++) {
      const event = this.ring[index]!
      if (event.seq > since && matchesTopic(topics, event.topic)) events.push(event)
    }
    return { kind: 'events', events }
  }

  flush(): void {
    this.flushScheduled = false
    if (!this.options.store) {
      this.unflushed = []
      return
    }
    const batch = this.unflushed
    this.unflushed = []
    try {
      this.options.store.persist(batch, { ...this.state })
    } catch (error) {
      console.error('[runtime-events] could not persist events:', error)
    }
  }

  private scheduleFlush(): void {
    if (this.flushScheduled) return
    this.flushScheduled = true
    const schedule = this.options.schedule ?? ((flush) => { setTimeout(flush, 0) })
    schedule(() => this.flush())
  }
}
