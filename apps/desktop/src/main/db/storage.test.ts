import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { captureImages, digest, imageBlocks, storedImages } from '../context-store'
import { getRawSqlite, initDb } from './index'
import { convertNextImage, manageStorage, reclaimBatch, startStorageMaintenance, storageInfo, trimActionOutput, upgradeStorageOnStop } from './storage'

let dir: string
let db: Database.Database
beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-storage-'))
  await initDb(dir, 'test')
  db = getRawSqlite()
})
afterEach(() => {
  if (db.open) db.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

it('keeps legacy and binary images readable with the same keys, order and encoded budget', () => {
  db.exec(`INSERT INTO sessions(local_id,initial_prompt,started_at,last_activity_at) VALUES ('s','',1,2);
    INSERT INTO agents(local_id,session_local_id,harness_id,started_at,last_activity_at) VALUES ('a','s','codex',1,2)`)
  const data = Buffer.alloc(100_001, 5).toString('base64')
  const key = digest(data)
  db.prepare("INSERT INTO session_images(agent_id,digest,name,mime,data,source) VALUES ('a',?,'old','image/png',?,'codex')").run(key, data)
  captureImages('a', 'codex', ['Zg==', 'Zm8=', 'Zm9v', 'Zg', data].map(content => ({ content, mimeType: 'image/png', name: 'new' })))
  const before = storedImages('a')
  expect(before.map(i => i.size)).toEqual([2, 4, 4, 4, data.length])
  expect(imageBlocks('a', [key])[0]!.source.data).toBe(data)
  let cursor: number | null = 0
  while (cursor !== null) cursor = convertNextImage(db, cursor)
  expect(db.prepare('SELECT count(bytes) FROM session_images').pluck().get()).toBe(4)
  expect(storedImages('a')).toEqual(before)
  expect(imageBlocks('a', before.map(i => i.digest)).map(i => i.source.data)).toEqual(['Zg', 'Zm9v', 'Zm8=', 'Zg==', data])
  expect(storageInfo(db).images).toBeGreaterThan(100_000)
  db.exec("DELETE FROM sessions WHERE local_id='s'")
  expect(storedImages('a')).toEqual([])
})

it('reserves reusable pages automatically and reclaims more on request', async () => {
  db.exec('CREATE TABLE scratch (data BLOB); INSERT INTO scratch VALUES(zeroblob(2000000)); DELETE FROM scratch')
  const before = storageInfo(db)
  expect(before.incremental).toBe(true)
  expect(before.usage).toBeGreaterThan(0)
  expect(before.free).toBeGreaterThan(1_000_000)
  expect(reclaimBatch(db, 4)).toBe(true)
  expect(before.free - storageInfo(db).free).toBe(4 * 4096)
  for (let i = 0; i < 20 && reclaimBatch(db, 64); i++) { /* drain */ }
  expect(storageInfo(db).free).toBeGreaterThan(0)
  expect((await manageStorage(db, 'reclaim')).free).toBe(0)
  expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
})

it('converts a legacy file in place on stop and preserves app state', async () => {
  db.exec("PRAGMA auto_vacuum=NONE; VACUUM; INSERT INTO app_state VALUES('sample','value')")
  expect((await manageStorage(db, 'reclaim')).scheduled).toBe(true)
  upgradeStorageOnStop(db)
  expect(storageInfo(db)).toMatchObject({ incremental: true, scheduled: false, wal: 0 })
  expect(db.prepare("SELECT value FROM app_state WHERE key='sample'").pluck().get()).toBe('value')
})

it('trims only opted-in old output beyond each project limit and keeps run metadata', async () => {
  const insert = db.prepare("INSERT INTO action_runs(id,project_path,worktree_path,action_id,trigger,status,started_at,ended_at,output_tail) VALUES (?,?,'w','dev','manual','succeeded',1,?,'log')")
  for (let i = 0; i < 102; i++) insert.run(String(i), 'a', i)
  insert.run('recent', 'a', Date.now())
  insert.run('other', 'b', 1)
  insert.run('active', 'a', null)
  const cleared = db.prepare("SELECT count(*) FROM action_runs WHERE output_tail=''").pluck()
  trimActionOutput(db)
  expect(cleared.get()).toBe(0)
  await manageStorage(db, 'trim')
  trimActionOutput(db)
  expect(cleared.get()).toBe(3)
  expect(db.prepare('SELECT count(*) FROM action_runs').pluck().get()).toBe(105)
})

it('backs off after a write, resumes while idle and stops with the daemon', () => {
  vi.useFakeTimers()
  const stop = startStorageMaintenance(db)
  try {
    db.exec('CREATE TABLE scratch (data BLOB); INSERT INTO scratch VALUES(zeroblob(2000000)); DELETE FROM scratch')
    const initial = storageInfo(db).free
    vi.advanceTimersByTime(15_000)
    expect(storageInfo(db).free).toBe(initial)
    vi.advanceTimersByTime(130_000)
    const remaining = storageInfo(db).free
    expect(remaining).toBeLessThan(initial)
    stop()
    vi.advanceTimersByTime(60_000)
    expect(storageInfo(db).free).toBe(remaining)
  } finally {
    stop()
    vi.useRealTimers()
  }
})
