import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventLog } from '@agentkeeper/runtime'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { getRawSqlite, initDb } from '../db/index'
import { sqliteEventStore } from './event-store'

let dir: string

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-event-store-'))
  await initDb(dir, 'test')
})
afterAll(() => { getRawSqlite().close(); fs.rmSync(dir, { recursive: true, force: true }) })

it('keeps the newest events across a restart and reports what was pruned', () => {
  const store = sqliteEventStore()
  const log = new EventLog({ capacity: 3, store, schedule: () => {} })
  const at = new Date(1_700_000_000_000)
  for (let seq = 1; seq <= 5; seq++) log.record({ seq, at: seq, topic: 'session.status', payload: { seq, at } })
  log.flush()

  const reopened = new EventLog({ capacity: 3, store: sqliteEventStore(), schedule: () => {} })
  expect(reopened.lastSeq).toBe(5)
  expect(reopened.prunedThrough).toBe(2)
  const replay = reopened.replay(3, ['*'])
  expect(replay).toMatchObject({ kind: 'events', events: [{ seq: 4 }, { seq: 5 }] })
  expect((replay as { events: Array<{ payload: { at: Date } }> }).events[0]!.payload.at).toEqual(at)
  expect(reopened.replay(1, ['*'])).toMatchObject({ kind: 'snapshot-required', reason: 'gap' })
  expect(getRawSqlite().prepare('SELECT count(*) AS n FROM runtime_events').get()).toEqual({ n: 3 })
})
