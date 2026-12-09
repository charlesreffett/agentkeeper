import fs from 'node:fs'
import path from 'node:path'
import { webContents } from 'electron'
import type { HarnessAdapter, HarnessUsageReader } from '@agentkeeper/core'
import { getRawSqlite } from '../db/index'
import { harnessRegistry } from '../harness'
import { litellmRefreshedAt, lookupUsagePricing, refreshFromLiteLLM } from '../pricing'
import { settingsStore } from '../settings'
import { IPC_CHANNELS, type UsageRetentionInfo, type UsageScanStatus } from '../../shared/ipc-contract'
import { Attributor, pruneUsage, UsageIngest } from './ingest'

const DAY_MS = 86_400_000
const RESCAN_INTERVAL_MS = 5 * 60_000
const PRICING_MAX_AGE_MS = 7 * DAY_MS
const CHUNK_BYTES = 4 * 1024 * 1024
const PRUNE_GRACE_MS = 7 * DAY_MS

interface FileCursor {
  ino: number
  size: number
  mtime_ms: number
  offset: number
  state: string
}

let status: UsageScanStatus = { running: false, filesTotal: 0, filesDone: 0, lastScanAt: null, lastError: null }
let inflight: Promise<void> | null = null
let timer: ReturnType<typeof setInterval> | null = null

function broadcast(): void {
  for (const wc of webContents.getAllWebContents()) {
    if (!wc.isDestroyed()) wc.send(IPC_CHANNELS.usageScanProgress, { ...status })
  }
}

export function getUsageScanStatus(): UsageScanStatus {
  return { ...status }
}

/** Oldest timestamp the Usage view keeps or shows. */
export function usageCutoffMs(now = Date.now()): number {
  const days = settingsStore.get().usageRetentionDays
  return days === null ? 0 : now - days * DAY_MS
}

async function listTranscripts(reader: HarnessUsageReader): Promise<string[]> {
  const out: string[] = []
  for (const root of reader.roots()) {
    let entries: string[]
    try {
      entries = await fs.promises.readdir(root, { recursive: true }) as string[]
    } catch {
      continue
    }
    for (const rel of entries) {
      const file = path.join(root, rel)
      if (rel.endsWith('.jsonl') && (reader.includeFile?.(file) ?? true)) out.push(file)
    }
  }
  return out
}

/** Reads complete lines from `start`; a trailing partial line is left for the
 *  next scan so a record being written is never parsed half-finished. */
async function readNewLines(file: string, start: number, size: number, onLine: (line: string) => void): Promise<number> {
  const handle = await fs.promises.open(file, 'r')
  try {
    let position = start
    let carry = Buffer.alloc(0)
    let consumed = start
    while (position < size) {
      const length = Math.min(CHUNK_BYTES, size - position)
      const buf = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buf, 0, length, position)
      if (bytesRead === 0) break
      position += bytesRead
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead)
      let lineStart = 0
      let nl = data.indexOf(10)
      while (nl !== -1) {
        if (nl > lineStart) onLine(data.toString('utf8', lineStart, nl))
        lineStart = nl + 1
        nl = data.indexOf(10, lineStart)
      }
      consumed = position - (data.length - lineStart)
      carry = Buffer.from(data.subarray(lineStart))
    }
    return consumed
  } finally {
    await handle.close()
  }
}

async function scanAdapter(adapter: HarnessAdapter, reader: HarnessUsageReader, files: string[], cutoffMs: number): Promise<void> {
  const sqlite = getRawSqlite()
  const getCursor = sqlite.prepare('SELECT ino, size, mtime_ms, offset, state FROM usage_scan_files WHERE path = ?')
  const putCursor = sqlite.prepare(`
    INSERT INTO usage_scan_files (path, harness_id, ino, size, mtime_ms, offset, state, scanned_at)
    VALUES (@path, @harness, @ino, @size, @mtime, @offset, @state, @now)
    ON CONFLICT(path) DO UPDATE SET ino = excluded.ino, size = excluded.size, mtime_ms = excluded.mtime_ms,
      offset = excluded.offset, state = excluded.state, scanned_at = excluded.scanned_at
  `)
  const attributor = new Attributor(sqlite)
  const ingest = new UsageIngest(sqlite, lookupUsagePricing)

  for (const file of files) {
    try {
      const stat = await fs.promises.stat(file)
      // A file untouched since before the window holds nothing we keep.
      if (stat.mtimeMs < cutoffMs) continue
      const cursor = getCursor.get(file) as FileCursor | undefined
      if (cursor && cursor.ino === stat.ino && cursor.size === stat.size && cursor.mtime_ms === Math.floor(stat.mtimeMs)) continue
      // Same inode and grown: read the appended bytes. Anything else is a
      // rewrite; reread from the start and let usage_seen absorb repeats.
      const resume = cursor && cursor.ino === stat.ino && stat.size >= cursor.offset
      const start = resume ? cursor.offset : 0
      const state = resume ? JSON.parse(cursor.state) as Record<string, unknown> : reader.initState?.(file) ?? {}

      const records: ReturnType<HarnessUsageReader['parseLine']> = []
      const offset = await readNewLines(file, start, stat.size, (line) => {
        if (!reader.markers.some((m) => line.includes(m))) return
        for (const r of reader.parseLine(line, state)) if (r.timestampMs >= cutoffMs) records.push(r)
      })

      sqlite.transaction(() => {
        for (const r of records) ingest.ingest(adapter.id, r, attributor.attribute(r))
        putCursor.run({
          path: file, harness: adapter.id, ino: stat.ino, size: stat.size, mtime: Math.floor(stat.mtimeMs),
          offset, state: JSON.stringify(state), now: Date.now(),
        })
      })()
    } catch (error) {
      console.warn(`[usage] skipped ${file}:`, error instanceof Error ? error.message : error)
    } finally {
      status.filesDone++
      if (status.filesDone % 50 === 0) broadcast()
      // Yield so a first scan over hundreds of MB never stalls IPC.
      await new Promise((resolve) => setImmediate(resolve))
    }
  }
}

async function refreshPricingIfStale(): Promise<void> {
  const at = litellmRefreshedAt()
  if (at !== null && Date.now() - at < PRICING_MAX_AGE_MS) return
  try {
    await refreshFromLiteLLM()
  } catch (error) {
    console.warn('[usage] pricing refresh failed:', error instanceof Error ? error.message : error)
  }
}

function prune(): void {
  const settings = settingsStore.get()
  // Lowering retention is reversible until the grace period ends.
  if (settings.usagePendingPruneAfter !== null) {
    if (Date.now() < settings.usagePendingPruneAfter) return
    settingsStore.set({ usagePendingPruneAfter: null })
  }
  pruneUsage(getRawSqlite(), usageCutoffMs())
}

async function runScan(): Promise<void> {
  const cutoffMs = usageCutoffMs()
  await refreshPricingIfStale()
  const work: Array<{ adapter: HarnessAdapter; reader: HarnessUsageReader; files: string[] }> = []
  for (const adapter of harnessRegistry.list()) {
    if (!adapter.usage) continue
    work.push({ adapter, reader: adapter.usage, files: await listTranscripts(adapter.usage) })
  }
  status = { ...status, running: true, filesDone: 0, filesTotal: work.reduce((n, w) => n + w.files.length, 0), lastError: null }
  broadcast()
  for (const w of work) await scanAdapter(w.adapter, w.reader, w.files, cutoffMs)
  const sqlite = getRawSqlite()
  sqlite.transaction(() => new UsageIngest(sqlite, lookupUsagePricing).seedFromLedger(cutoffMs))()
  prune()
}

export function getUsageRetention(): UsageRetentionInfo {
  const settings = settingsStore.get()
  const earliest = (getRawSqlite().prepare('SELECT MIN(hour) AS h FROM usage_hourly').get() as { h: number | null }).h
  return { retentionDays: settings.usageRetentionDays, pendingPruneAfter: settings.usagePendingPruneAfter, earliestHour: earliest }
}

export function setUsageRetention(days: number | null): UsageRetentionInfo {
  const previous = settingsStore.get().usageRetentionDays
  if (days === previous) return getUsageRetention()
  const lowering = days !== null && (previous === null || days < previous)
  if (lowering) {
    // Hidden at once (queries clamp to the new cutoff), deleted only after the grace period.
    settingsStore.set({ usageRetentionDays: days, usagePendingPruneAfter: Date.now() + PRUNE_GRACE_MS })
  } else {
    settingsStore.set({ usageRetentionDays: days, usagePendingPruneAfter: null })
    // Earlier scans skipped lines older than the old cutoff but still advanced
    // past them. Forget the cursors so the next scan re-reads whole files;
    // usage_seen keeps already-counted calls from being added twice.
    const rescanAll = () => {
      getRawSqlite().prepare('DELETE FROM usage_scan_files').run()
      void scanUsage()
    }
    // A scan already running would write back cursors under the old cutoff.
    if (inflight) void inflight.then(rescanAll)
    else rescanAll()
  }
  return getUsageRetention()
}

/** Coalesces concurrent requests onto one in-flight scan. */
export function scanUsage(): Promise<void> {
  if (inflight) return inflight
  inflight = runScan()
    .catch((error: unknown) => {
      status.lastError = error instanceof Error ? error.message : String(error)
      console.error('[usage] scan failed:', error)
    })
    .finally(() => {
      status = { ...status, running: false, lastScanAt: Date.now() }
      inflight = null
      broadcast()
    })
  return inflight
}

export function startUsageScanner(): void {
  setTimeout(() => void scanUsage(), 5_000)
  timer = setInterval(() => void scanUsage(), RESCAN_INTERVAL_MS)
}

export function stopUsageScanner(): void {
  if (timer) clearInterval(timer)
  timer = null
}
