import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { getRawSqlite, initDb } from './db/index'
import { getAllStats, recordUnattendedTurn, setDesktopPresence, upsertStats } from './stats'

vi.mock('./cost-ledger', () => ({ getSessionTokenBreakdowns: () => ({}) }))

let dir: string
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-stats-'))
  await initDb(dir, 'test')
})
afterAll(() => { getRawSqlite().close(); fs.rmSync(dir, { recursive: true, force: true }) })

const turn = {
  sessionId: 's', agentLocalId: 's', inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 1, cacheCreationInputTokens: 0,
  totalCostUsd: 0.5, inputCostUsd: 0, outputCostUsd: 0, cacheReadCostUsd: 0, cacheCreationCostUsd: 0,
}

it('counts a turn itself only while no desktop does', () => {
  upsertStats('s', 100, 1, 2, 40)
  setDesktopPresence(() => true)
  recordUnattendedTurn(turn)
  expect(getAllStats()[0]).toMatchObject({ totalTokens: 100, turnCount: 2, inProgressTokens: 40 })
  setDesktopPresence(() => false)
  recordUnattendedTurn(turn)
  recordUnattendedTurn({ ...turn, sessionId: 'new' })
  expect(getAllStats()).toEqual(expect.arrayContaining([
    expect.objectContaining({ sessionLocalId: 's', totalTokens: 116, totalCostUsd: 1.5, turnCount: 3, inProgressTokens: 0 }),
    expect.objectContaining({ sessionLocalId: 'new', totalTokens: 16, turnCount: 1 }),
  ]))
})
