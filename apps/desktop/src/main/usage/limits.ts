import { webContents } from 'electron'
import type { SDKRateLimitInfo } from '@anthropic-ai/claude-agent-sdk'
import type { HarnessLimitSnapshot } from '@agentkeeper/core'
import { getRawSqlite } from '../db/index'
import { harnessRegistry } from '../harness'
import { applyClaudeRateLimitEvent } from '../harness/claude-limits'
import { IPC_CHANNELS, type UsageLimitsEntry, type UsageLimitsRefresh } from '../../shared/ipc-contract'

const STATE_KEY = 'usage.limits'
// Reading Claude limits spawns a CLI process, so background refreshes are rate-limited.
const STALE_MS = 10 * 60_000

const refreshing = new Map<string, Promise<void>>()

function load(): Record<string, HarnessLimitSnapshot> {
  const row = getRawSqlite().prepare('SELECT value FROM app_state WHERE key = ?').get(STATE_KEY) as { value: string } | undefined
  if (!row) return {}
  try {
    return JSON.parse(row.value) as Record<string, HarnessLimitSnapshot>
  } catch {
    return {}
  }
}

function save(all: Record<string, HarnessLimitSnapshot>): void {
  getRawSqlite()
    .prepare('INSERT INTO app_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(STATE_KEY, JSON.stringify(all))
}

function entries(): UsageLimitsEntry[] {
  const stored = load()
  return harnessRegistry.list()
    .filter((adapter) => typeof adapter.readLimits === 'function')
    .map((adapter) => ({
      harnessId: adapter.id,
      harnessName: adapter.name,
      snapshot: stored[adapter.id] ?? null,
      refreshing: refreshing.has(adapter.id),
    }))
}

function broadcast(): void {
  const payload = entries()
  for (const wc of webContents.getAllWebContents()) {
    if (!wc.isDestroyed()) wc.send(IPC_CHANNELS.usageLimitsChanged, payload)
  }
}

function refreshHarness(id: string): Promise<void> {
  const existing = refreshing.get(id)
  if (existing) return existing
  const adapter = harnessRegistry.get(id)
  if (!adapter?.readLimits) return Promise.resolve()
  const task = adapter.readLimits()
    .then((snapshot) => {
      const all = load()
      all[id] = snapshot
      save(all)
    })
    .catch((error: unknown) => {
      const all = load()
      // Keep the last good reading; only record the failure when there is none.
      if (!all[id]) {
        all[id] = { available: false, reason: error instanceof Error ? error.message : String(error), windows: [], capturedAt: Date.now() }
        save(all)
      }
      console.warn(`[usage] limits for ${id} failed:`, error)
    })
    .finally(() => {
      refreshing.delete(id)
      broadcast()
    })
  refreshing.set(id, task)
  broadcast()
  return task
}

export async function getUsageLimits(mode: UsageLimitsRefresh): Promise<UsageLimitsEntry[]> {
  if (mode !== 'cached') {
    const stored = load()
    const due = entries()
      .map((e) => e.harnessId)
      .filter((id) => mode === 'force' || !stored[id] || Date.now() - stored[id]!.capturedAt > STALE_MS)
    const tasks = due.map(refreshHarness)
    if (mode === 'force') await Promise.all(tasks)
  }
  return entries()
}

export function getStoredLimitSnapshot(harnessId: string): HarnessLimitSnapshot | null {
  return load()[harnessId] ?? null
}

export function recordClaudeRateLimitEvent(info: SDKRateLimitInfo): void {
  const all = load()
  const next = applyClaudeRateLimitEvent(all['claude-code'] ?? null, info)
  if (!next) return
  all['claude-code'] = next
  save(all)
  broadcast()
}
