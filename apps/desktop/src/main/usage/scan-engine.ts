import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import type { HarnessUsageReader } from '@agentkeeper/core'
import { claudeUsageReader } from '../harness/claude-usage'
import { codexUsageReader } from '../harness/codex-usage'
import { grokUsageReader } from '../harness/grok-usage'
import type { ModelPricing } from '../pricing'
import { Attributor, UsageIngest } from './ingest'
import { usagePricingFrom } from './pricing'
import { InternalError } from '../translate'

export interface UsageScanSource { id: string; roots: string[] }
export interface ScanProgress { filesTotal: number; filesDone: number }
type Sqlite = InstanceType<typeof Database>
interface FileCursor { ino: number; size: number; mtime_ms: number; offset: number; state: string }

function readerFor(source: UsageScanSource): HarnessUsageReader {
  // Only transcript readers belong in this process; importing the adapter
  // registry would also initialize Electron, credentials, and agent drivers.
  const reader = source.id === 'claude-code' ? claudeUsageReader(() => '')
    : source.id === 'codex' ? codexUsageReader(() => '')
      : source.id === 'grok' ? grokUsageReader() : null
  if (!reader) throw new InternalError(`No background usage reader for ${source.id}`)
  return { ...reader, roots: () => source.roots }
}

async function listTranscripts(reader: HarnessUsageReader): Promise<string[]> {
  const files: string[] = []
  for (const root of reader.roots()) {
    try {
      for (const rel of await fs.promises.readdir(root, { recursive: true })) {
        const file = path.join(root, rel)
        if (rel.endsWith('.jsonl') && (reader.includeFile?.(file) ?? true)) files.push(file)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  return [...new Set(files)]
}

// Bounded batches keep write locks short even for a single enormous transcript.
// A trailing partial line is left behind the cursor until its newline arrives.
export async function* readLineBatches(file: string, start: number, size: number) {
  const handle = await fs.promises.open(file, 'r')
  try {
    let position = start
    let carry = Buffer.alloc(0)
    while (position < size) {
      const buf = Buffer.alloc(Math.min(256 * 1024, size - position))
      const { bytesRead } = await handle.read(buf, 0, buf.length, position)
      if (!bytesRead) break
      position += bytesRead
      const data = Buffer.concat([carry, buf.subarray(0, bytesRead)])
      const dataStart = position - data.length
      let lineStart = 0
      let lines: string[] = []
      let nl = data.indexOf(10)
      while (nl !== -1) {
        lines.push(data.toString('utf8', lineStart, nl))
        lineStart = nl + 1
        if (lines.length === 256) {
          yield { lines, offset: dataStart + lineStart }
          lines = []
        }
        nl = data.indexOf(10, lineStart)
      }
      if (lines.length) yield { lines, offset: dataStart + lineStart }
      carry = Buffer.from(data.subarray(lineStart))
    }
  } finally {
    await handle.close()
  }
}

export async function runTranscriptScan(
  sqlite: Sqlite, sources: UsageScanSource[], prices: Record<string, ModelPricing>, cutoffMs: number,
  progress: (value: ScanProgress) => void,
): Promise<void> {
  const work = await Promise.all(sources.map(async (source) => {
    const reader = readerFor(source)
    return { source, reader, files: await listTranscripts(reader) }
  }))
  const status = { filesTotal: work.reduce((n, w) => n + w.files.length, 0), filesDone: 0 }
  progress({ ...status })
  const ingest = new UsageIngest(sqlite, (model) => usagePricingFrom(prices, model))
  const attributor = new Attributor(sqlite)
  const getCursor = sqlite.prepare('SELECT ino, size, mtime_ms, offset, state FROM usage_scan_files WHERE path = ?')
  const putCursor = sqlite.prepare(`
    INSERT INTO usage_scan_files (path, harness_id, ino, size, mtime_ms, offset, state, scanned_at)
    VALUES (@path, @harness, @ino, @size, @mtime, @offset, @state, @now)
    ON CONFLICT(path) DO UPDATE SET ino = excluded.ino, size = excluded.size, mtime_ms = excluded.mtime_ms,
      offset = excluded.offset, state = excluded.state, scanned_at = excluded.scanned_at
  `)
  let lastProgress = Date.now()
  for (const { source, reader, files } of work) {
    const existingFiles = new Set(files)
    for (const row of sqlite.prepare('SELECT path FROM usage_scan_files WHERE harness_id = ?').all(source.id) as Array<{ path: string }>) {
      if (!existingFiles.has(row.path)) sqlite.prepare('DELETE FROM usage_scan_files WHERE path = ?').run(row.path)
    }
    for (const file of files) {
      try {
        const stat = await fs.promises.stat(file)
        if (stat.mtimeMs < cutoffMs) continue
        const cursor = getCursor.get(file) as FileCursor | undefined
        if (cursor && cursor.ino === stat.ino && cursor.size === stat.size && cursor.mtime_ms === Math.floor(stat.mtimeMs)) continue
        const resume = cursor && cursor.ino === stat.ino && stat.size > cursor.size && stat.size >= cursor.offset
        let offset = resume ? cursor.offset : 0
        const state = resume ? JSON.parse(cursor.state) as Record<string, unknown> : reader.initState?.(file) ?? {}
        const saveCursor = (complete = false) => putCursor.run({
          path: file, harness: source.id, ino: stat.ino, size: complete ? stat.size : offset, mtime: Math.floor(stat.mtimeMs),
          offset, state: JSON.stringify(state), now: Date.now(),
        })
        for await (const batch of readLineBatches(file, offset, stat.size)) {
          const records = batch.lines.flatMap((line) => reader.markers.some((m) => line.includes(m)) ? reader.parseLine(line, state) : [])
          offset = batch.offset
          sqlite.transaction(() => {
            for (const r of records) if (r.timestampMs >= cutoffMs) ingest.ingest(source.id, r, attributor.attribute(r))
            saveCursor()
          }).immediate()
          if (Date.now() - lastProgress >= 250) { progress({ ...status }); lastProgress = Date.now() }
        }
        saveCursor(true)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code !== 'ENOENT' && code !== 'EACCES' && code !== 'EPERM') throw error
        if (code !== 'ENOENT') console.warn(`[usage] cannot read ${file}:`, error)
      } finally {
        status.filesDone++
        if (status.filesDone % 50 === 0 || Date.now() - lastProgress >= 250) {
          progress({ ...status })
          lastProgress = Date.now()
        }
      }
    }
  }
  sqlite.transaction(() => ingest.seedFromLedger(cutoffMs)).immediate()
  progress({ ...status })
}
