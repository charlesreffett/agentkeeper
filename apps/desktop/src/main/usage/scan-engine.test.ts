import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { coreMigrations } from '../db/core-migrations/registry'
import { runCoreMigrations } from '../db/core-migrations/runner'
import { readLineBatches, runTranscriptScan } from './scan-engine'

async function collect<T>(values: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = []
  for await (const value of values) out.push(value)
  return out
}

describe('background transcript scanning', () => {
  let root: string
  let db: InstanceType<typeof Database>
  const line = (id: number) => JSON.stringify({
    type: 'assistant', timestamp: '2026-12-09T12:00:00Z', sessionId: 'session', cwd: '/work',
    requestId: `r${id}`, message: { id: `m${id}`, model: 'claude-test', usage: { input_tokens: 10, output_tokens: 5 } },
  }) + '\n'
  const scan = () => runTranscriptScan(db, [{ id: 'claude-code', roots: [root] }], {}, 0, () => {})
  const totals = () => db.prepare('SELECT SUM(requests) AS requests, SUM(uncached_input) AS input FROM usage_hourly').get()

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'usage-scan-'))
    db = new Database(':memory:')
    runCoreMigrations(db, coreMigrations, 'test')
  })
  afterEach(async () => { db.close(); await fs.rm(root, { recursive: true, force: true }) })

  it('bounds batches and preserves UTF-8, byte offsets, and unfinished lines', async () => {
    const file = path.join(root, 'test.jsonl')
    const long = 'a'.repeat(256 * 1024 - 1) + '日本語'
    const complete = [long, ...Array.from({ length: 600 }, (_, i) => String(i))]
    const text = complete.join('\n') + '\npartial'
    await fs.writeFile(file, text)
    const batches = await collect(readLineBatches(file, 0, Buffer.byteLength(text)))
    expect(batches.every((b) => b.lines.length <= 256)).toBe(true)
    expect(batches.flatMap((b) => b.lines)).toEqual(complete)
    const offset = batches.at(-1)!.offset
    expect(offset).toBe(Buffer.byteLength(text) - 7)
    await fs.appendFile(file, ' finished\n')
    const resumed = await collect(readLineBatches(file, offset, (await fs.stat(file)).size))
    expect(resumed.flatMap((b) => b.lines)).toEqual(['partial finished'])
  })

  it('recovers after interruption between commits without dropping or double counting records', async () => {
    const file = path.join(root, 'test.jsonl')
    await fs.writeFile(file, Array.from({ length: 600 }, (_, i) => line(i)).join(''))
    db.exec("CREATE TRIGGER interrupt_scan BEFORE UPDATE ON usage_scan_files BEGIN SELECT RAISE(ABORT, 'interrupted'); END")
    await expect(scan()).rejects.toThrow('interrupted')
    expect(totals()).toEqual({ requests: 256, input: 2560 })
    db.exec('DROP TRIGGER interrupt_scan')
    await scan()
    await scan()
    expect(totals()).toEqual({ requests: 600, input: 6000 })
  })

  it('reads appended complete records, rescans rewrites, and keeps history after deletion', async () => {
    const file = path.join(root, 'test.jsonl')
    await fs.writeFile(file, line(1) + line(2).trimEnd())
    await scan()
    expect(totals()).toEqual({ requests: 1, input: 10 })
    await fs.appendFile(file, '\n')
    await scan()
    expect(totals()).toEqual({ requests: 2, input: 20 })
    // Same-sized rewrites must not resume at the old EOF.
    await fs.writeFile(file, line(3) + line(4))
    const future = new Date(Date.now() + 5_000)
    await fs.utimes(file, future, future)
    await scan()
    expect(totals()).toEqual({ requests: 4, input: 40 })
    await fs.unlink(file)
    await scan()
    expect(db.prepare('SELECT COUNT(*) AS n FROM usage_scan_files').get()).toEqual({ n: 0 })
    expect(totals()).toEqual({ requests: 4, input: 40 })
  })
})
