import type { Stats } from 'node:fs'
import chokidar, { type FSWatcher } from 'chokidar'
import { utilityProcess, type UtilityProcess } from 'electron'
import { appWebContents } from '../app-web-contents'
import workerPath from './scan-worker?modulePath'
import { getRawSqlite } from '../db/index'
import { harnessRegistry } from '../harness'
import { getAllPricing, litellmRefreshedAt, refreshFromLiteLLM } from '../pricing'
import { settingsStore } from '../settings'
import { IPC_CHANNELS, type UsageRetentionInfo, type UsageScanStatus } from '../../shared/ipc-contract'
import type { ScanReply, ScanRequest } from './scan-worker'
import { t } from '../translate'

const DAY_MS = 86_400_000
const RESCAN_INTERVAL_MS = 5 * 60_000
const PRICING_MAX_AGE_MS = 7 * DAY_MS
const PRUNE_GRACE_MS = 7 * DAY_MS

let status: UsageScanStatus = { running: false, filesTotal: 0, filesDone: 0, lastScanAt: null, lastError: null }
let inflight: Promise<void> | null = null
let timer: ReturnType<typeof setInterval> | null = null
let startup: ReturnType<typeof setTimeout> | null = null
let debounce: ReturnType<typeof setTimeout> | null = null
let watcher: FSWatcher | null = null
let child: UtilityProcess | null = null
let rescanRequested = false
let started = false

function broadcast(): void {
  for (const wc of appWebContents()) {
    if (!wc.isDestroyed()) wc.send(IPC_CHANNELS.usageScanProgress, { ...status })
  }
}

export function getUsageScanStatus(): UsageScanStatus { return { ...status } }

export function usageCutoffMs(now = Date.now()): number {
  const days = settingsStore.get().usageRetentionDays
  return days === null ? 0 : now - days * DAY_MS
}

async function refreshPricingIfStale(): Promise<void> {
  const at = litellmRefreshedAt()
  if (at !== null && Date.now() - at < PRICING_MAX_AGE_MS) return
  try { await refreshFromLiteLLM() }
  catch (error) { console.warn('[usage] pricing refresh failed:', error instanceof Error ? error.message : error) }
}

function sources() {
  return harnessRegistry.list().flatMap((adapter) => adapter.usage ? [{ id: adapter.id, roots: adapter.usage.roots() }] : [])
}

async function runScan(): Promise<void> {
  status = { ...status, running: true, filesDone: 0, filesTotal: 0, lastError: null }
  broadcast()
  await refreshPricingIfStale()
  if (!status.running) return
  await new Promise<void>((resolve, reject) => {
    const worker = utilityProcess.fork(workerPath, [], { serviceName: 'Usage scanner' }) // i18n-ignore: process name
    child = worker
    let settled = false
    const send = (request: ScanRequest) => worker.postMessage(request)
    worker.on('message', (reply: ScanReply) => {
      if (settled) return
      if (reply.type === 'progress') {
        status = { ...status, ...reply.progress }
        broadcast()
      } else if (reply.type === 'scanned') {
        // Consult the current retention setting after scanning: a change made
        // during a long backfill must still protect the seven-day grace period.
        const pending = settingsStore.get().usagePendingPruneAfter
        const grace = pending !== null && Date.now() < pending
        if (pending !== null && !grace) settingsStore.set({ usagePendingPruneAfter: null })
        send({ type: 'prune', cutoffMs: grace ? null : usageCutoffMs() })
      } else if (reply.type === 'error') {
        settled = true
        reject(new Error(reply.message))
      } else if (reply.type === 'done') {
        settled = true
        resolve()
      }
    })
    worker.once('exit', (code) => {
      if (child === worker) child = null
      if (!settled) reject(new Error(t('errors.scanner.usageScannerExitedBeforeFinishingCode', { code })))
    })
    send({ type: 'scan', dbPath: getRawSqlite().name, sources: sources(), prices: getAllPricing(), cutoffMs: usageCutoffMs() })
  })
}

// Events arriving during a scan need a follow-up: they may modify a file the
// worker already passed. A single pending request absorbs noisy write bursts.
export function scheduleUsageScan(): void {
  if (!started) return
  rescanRequested = true
  if (debounce || inflight) return
  debounce = setTimeout(() => {
    debounce = null
    rescanRequested = false
    void scanUsage()
  }, 400)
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

/** Coalesces concurrent manual refreshes onto one in-flight scan. */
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
      if (rescanRequested) scheduleUsageScan()
    })
  return inflight
}

export function startUsageScanner(): void {
  if (started) return
  started = true
  watcher = chokidar.watch(sources().flatMap((s) => s.roots), {
    ignoreInitial: true,
    // Watch directories too, so new dated Codex folders and Grok sessions
    // are discovered without registering every existing file ourselves.
    ignored: (file: string, stat?: Stats) => !!stat?.isFile() && !file.endsWith('.jsonl'),
    awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 },
  })
  watcher.on('all', () => scheduleUsageScan())
  watcher.on('error', (error) => console.warn('[usage] transcript watcher failed; periodic scans remain active:', error))
  startup = setTimeout(() => { startup = null; void scanUsage() }, 5_000)
  timer = setInterval(() => scheduleUsageScan(), RESCAN_INTERVAL_MS)
}

export function stopUsageScanner(): void {
  started = false
  rescanRequested = false
  if (timer) clearInterval(timer)
  if (startup) clearTimeout(startup)
  if (debounce) clearTimeout(debounce)
  timer = null
  startup = null
  debounce = null
  void watcher?.close()
  watcher = null
  child?.kill()
  child = null
  status = { ...status, running: false }
}
