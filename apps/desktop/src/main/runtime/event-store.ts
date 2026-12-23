import { decodeFrame, encodeFrame, type EventLogState, type EventLogStore, type LoggedEvent } from '@agentkeeper/runtime'
import { desc, eq, lte } from 'drizzle-orm'
import { getDb } from '../db/index'
import { runtimeEventLogState, runtimeEvents } from '../db/schema'

/** The runtime's replay buffer, kept in SQLite so it survives a restart. */
export function sqliteEventStore(): EventLogStore {
  return {
    load(limit: number) {
      const db = getDb()
      const state = db.select().from(runtimeEventLogState).where(eq(runtimeEventLogState.singleton, 1)).get()
      const rows = db.select().from(runtimeEvents).orderBy(desc(runtimeEvents.seq)).limit(limit).all().reverse()
      const events: LoggedEvent[] = []
      for (const row of rows) {
        try {
          events.push({ seq: row.seq, at: row.at, topic: row.topic, payload: decodeFrame(row.payload) })
        } catch {
          // A row that no longer decodes is skipped rather than failing startup.
        }
      }
      const oldest = rows[0]?.seq
      // Rows older than the oldest kept one were pruned, whatever the state says.
      const prunedThrough = Math.max(state?.prunedThrough ?? 0, oldest !== undefined ? oldest - 1 : 0)
      return { events, state: { lastSeq: Math.max(state?.lastSeq ?? 0, rows.at(-1)?.seq ?? 0), prunedThrough } }
    },
    persist(events: LoggedEvent[], state: EventLogState) {
      const db = getDb()
      db.transaction((tx) => {
        for (const event of events) {
          if (event.seq <= state.prunedThrough) continue
          tx.insert(runtimeEvents).values({ seq: event.seq, at: event.at, topic: event.topic, payload: encodeFrame(event.payload) }).onConflictDoNothing().run()
        }
        tx.delete(runtimeEvents).where(lte(runtimeEvents.seq, state.prunedThrough)).run()
        tx.insert(runtimeEventLogState)
          .values({ singleton: 1, lastSeq: state.lastSeq, prunedThrough: state.prunedThrough })
          .onConflictDoUpdate({ target: runtimeEventLogState.singleton, set: { lastSeq: state.lastSeq, prunedThrough: state.prunedThrough } })
          .run()
      })
    },
  }
}
