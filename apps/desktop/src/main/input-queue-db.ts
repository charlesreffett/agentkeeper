import { eq } from 'drizzle-orm'
import { getDb } from './db/index'
import { queuedMessages } from './db/schema'
import type { Attachment } from '../shared/ipc-contract'
import type { PersistedQueueEntry, QueuePersistence } from './input-queue'

export const queuePersistence: QueuePersistence = {
  loadAll() {
    return getDb().select().from(queuedMessages).orderBy(queuedMessages.position).all().map((row) => {
      let attachments: Attachment[] = []
      try { attachments = JSON.parse(row.attachments) as Attachment[] } catch { /* keep text */ }
      return {
        id: row.id,
        agentLocalId: row.agentLocalId,
        sessionLocalId: row.sessionLocalId,
        text: row.text,
        attachments,
        createdAt: row.createdAt,
        position: row.position,
        maxAccess: row.maxAccess ?? null,
      }
    })
  },
  insert(entry: PersistedQueueEntry) {
    getDb().insert(queuedMessages).values({
      ...entry,
      attachments: JSON.stringify(entry.attachments),
    }).run()
  },
  updateText(id, text) {
    getDb().update(queuedMessages).set({ text }).where(eq(queuedMessages.id, id)).run()
  },
  updatePosition(id, position) {
    getDb().update(queuedMessages).set({ position }).where(eq(queuedMessages.id, id)).run()
  },
  updateMaxAccess(id, maxAccess) {
    getDb().update(queuedMessages).set({ maxAccess }).where(eq(queuedMessages.id, id)).run()
  },
  delete(id) {
    getDb().delete(queuedMessages).where(eq(queuedMessages.id, id)).run()
  },
}
