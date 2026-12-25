import { randomUUID } from 'node:crypto'
import type { AccessLevel, Attachment, QueuedMessage } from '../shared/ipc-contract'

export type QueuedUserInput = {
  type: 'user'
  message: { role: 'user'; content: unknown }
  uuid?: string
}

export interface QueueEntry {
  id: string
  agentLocalId: string
  sessionLocalId: string
  text: string
  attachments: Attachment[]
  createdAt: number
  position: number
  state: 'pending' | 'held'
  /** Harness-facing uuid. Starts equal to `id`; a Claude edit cancels the
   *  queued command and pushes a replacement, which needs a fresh uuid. */
  deliveryId: string
  /** Prepared message handed to the harness; memory only, rebuilt from
   *  text + attachments when a held entry is sent. */
  message: QueuedUserInput | null
  /** Written by a limited device: never delivered to a session that has been
   *  given more access than this since. Null for the owner's own messages. */
  maxAccess: AccessLevel | null
}

export type PersistedQueueEntry = Pick<
  QueueEntry,
  'id' | 'agentLocalId' | 'sessionLocalId' | 'text' | 'attachments' | 'createdAt' | 'position' | 'maxAccess'
>

export interface QueuePersistence {
  loadAll(): PersistedQueueEntry[]
  insert(entry: PersistedQueueEntry): void
  updateText(id: string, text: string): void
  updatePosition(id: string, position: number): void
  updateMaxAccess(id: string, maxAccess: AccessLevel | null): void
  delete(id: string): void
}

export class InputQueueStore {
  private readonly entries = new Map<string, QueueEntry>()
  private loaded = false
  private nextPosition = 0

  constructor(
    private readonly persistence: QueuePersistence,
    private readonly onChange: (agentLocalId: string, sessionLocalId: string) => void = () => {},
  ) {}

  // Lazy so the DB is opened by app startup before the first read, and so a
  // restart resurfaces every persisted row as held — no process owns it.
  private ensureLoaded(): void {
    if (this.loaded) return
    this.loaded = true
    for (const row of this.persistence.loadAll()) {
      this.entries.set(row.id, { ...row, state: 'held', deliveryId: row.id, message: null })
      this.nextPosition = Math.max(this.nextPosition, row.position + 1)
    }
  }

  add(input: {
    id?: string
    agentLocalId: string
    sessionLocalId: string
    text: string
    attachments?: Attachment[]
    state: QueueEntry['state']
    maxAccess?: AccessLevel | null
  }): QueueEntry {
    this.ensureLoaded()
    const id = input.id ?? randomUUID()
    const entry: QueueEntry = {
      id,
      agentLocalId: input.agentLocalId,
      sessionLocalId: input.sessionLocalId,
      text: input.text,
      attachments: input.attachments ?? [],
      createdAt: Date.now(),
      position: this.nextPosition++,
      state: input.state,
      deliveryId: id,
      message: null,
      maxAccess: input.maxAccess ?? null,
    }
    // Persist first: a failed insert must not leave an entry only in memory.
    this.persistence.insert({
      id,
      agentLocalId: entry.agentLocalId,
      sessionLocalId: entry.sessionLocalId,
      text: entry.text,
      attachments: entry.attachments,
      createdAt: entry.createdAt,
      position: entry.position,
      maxAccess: entry.maxAccess,
    })
    this.entries.set(id, entry)
    this.changed(entry)
    return entry
  }

  get(id: string): QueueEntry | undefined {
    this.ensureLoaded()
    return this.entries.get(id)
  }

  findByDelivery(agentLocalId: string, deliveryId: string): QueueEntry | undefined {
    this.ensureLoaded()
    for (const entry of this.entries.values()) {
      if (entry.agentLocalId === agentLocalId && entry.deliveryId === deliveryId) return entry
    }
    return undefined
  }

  listForAgent(agentLocalId: string): QueueEntry[] {
    this.ensureLoaded()
    return this.sorted((entry) => entry.agentLocalId === agentLocalId)
  }

  listForSession(id: string): QueueEntry[] {
    this.ensureLoaded()
    return this.sorted((entry) => entry.sessionLocalId === id || entry.agentLocalId === id)
  }

  hasPending(agentLocalId: string): boolean {
    return this.listForAgent(agentLocalId).some((entry) => entry.state === 'pending')
  }

  setText(id: string, text: string): void {
    const entry = this.get(id)
    if (!entry) return
    entry.text = text
    this.persistence.updateText(id, text)
    this.changed(entry)
  }

  setMaxAccess(id: string, maxAccess: AccessLevel | null): void {
    const entry = this.get(id)
    if (!entry || entry.maxAccess === maxAccess) return
    entry.maxAccess = maxAccess
    this.persistence.updateMaxAccess(id, maxAccess)
  }

  /** Move one entry ahead of this agent's other messages without disturbing
   *  the global position range used by other agents. */
  promote(id: string): QueueEntry | undefined {
    const entry = this.get(id)
    if (!entry) return undefined
    const ordered = this.listForAgent(entry.agentLocalId)
    const index = ordered.indexOf(entry)
    if (index <= 0) return entry
    const positions = ordered.map((item) => item.position)
    ordered.splice(index, 1)
    ordered.unshift(entry)
    ordered.forEach((item, nextIndex) => {
      item.position = positions[nextIndex]!
      this.persistence.updatePosition(item.id, item.position)
    })
    this.changed(entry)
    return entry
  }

  markPending(id: string, message: QueuedUserInput): void {
    const entry = this.get(id)
    if (!entry) return
    entry.state = 'pending'
    entry.message = message
    this.changed(entry)
  }

  hold(id: string): void {
    const entry = this.get(id)
    if (!entry || entry.state === 'held') return
    entry.state = 'held'
    entry.message = null
    this.changed(entry)
  }

  /** The harness that held this agent's pending input is gone (interrupt,
   *  terminal error, restart); keep the messages for the user to resend. */
  holdAll(agentLocalId: string): void {
    let first: QueueEntry | undefined
    for (const entry of this.listForAgent(agentLocalId)) {
      if (entry.state !== 'pending') continue
      entry.state = 'held'
      entry.message = null
      first ??= entry
    }
    if (first) this.changed(first)
  }

  remove(id: string): QueueEntry | undefined {
    const entry = this.get(id)
    if (!entry) return undefined
    this.entries.delete(id)
    this.persistence.delete(id)
    this.changed(entry)
    return entry
  }

  /** The session row is gone; its DB rows went with it via cascade. */
  forgetSession(sessionLocalId: string): void {
    this.ensureLoaded()
    for (const [id, entry] of this.entries) {
      if (entry.sessionLocalId === sessionLocalId) this.entries.delete(id)
    }
  }

  private sorted(match: (entry: QueueEntry) => boolean): QueueEntry[] {
    return [...this.entries.values()].filter(match).sort((a, b) => a.position - b.position)
  }

  private changed(entry: QueueEntry): void {
    this.onChange(entry.agentLocalId, entry.sessionLocalId)
  }
}

export function toQueuedMessage(entry: QueueEntry): QueuedMessage {
  return {
    id: entry.id,
    agentLocalId: entry.agentLocalId,
    sessionLocalId: entry.sessionLocalId,
    text: entry.text,
    attachmentNames: entry.attachments.map((a) => a.name),
    createdAt: entry.createdAt,
    state: entry.state,
  }
}
