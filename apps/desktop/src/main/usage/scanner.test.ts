import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  fork: vi.fn(), watch: vi.fn(), send: vi.fn(),
  settings: { usageRetentionDays: 90 as number | null, usagePendingPruneAfter: null as number | null },
  setSettings: vi.fn(),
}))
vi.mock('electron', () => ({
  utilityProcess: { fork: mocks.fork },
  webContents: { getAllWebContents: () => [{ isDestroyed: () => false, send: mocks.send }] },
}))
vi.mock('chokidar', () => ({ default: { watch: mocks.watch } }))
vi.mock('./scan-worker?modulePath', () => ({ default: '/scan-worker.js' }))
vi.mock('../harness', () => ({ harnessRegistry: { list: () => [{ id: 'claude-code', usage: { roots: () => ['/transcripts'] } }] } }))
vi.mock('../pricing', () => ({ getAllPricing: () => ({}), litellmRefreshedAt: () => Date.now(), refreshFromLiteLLM: vi.fn() }))
vi.mock('../settings', () => ({ settingsStore: { get: () => mocks.settings, set: mocks.setSettings } }))
vi.mock('../db/index', () => ({ getRawSqlite: () => ({ name: '/usage.db' }) }))

import { getUsageScanStatus, scanUsage, startUsageScanner, stopUsageScanner } from './scanner'

class Child extends EventEmitter {
  postMessage = vi.fn()
  kill = vi.fn(() => { this.emit('exit', 0); return true })
  complete() { this.emit('message', { type: 'scanned' }); this.emit('message', { type: 'done' }); this.emit('exit', 0) }
}

describe('usage scan scheduling', () => {
  let watcher: EventEmitter & { close: ReturnType<typeof vi.fn> }
  let children: Child[]
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    children = []
    watcher = Object.assign(new EventEmitter(), { close: vi.fn() })
    mocks.watch.mockReturnValue(watcher)
    mocks.fork.mockImplementation(() => { const child = new Child(); children.push(child); return child })
    mocks.settings.usagePendingPruneAfter = null
    mocks.setSettings.mockImplementation((patch) => Object.assign(mocks.settings, patch))
  })
  afterEach(async () => {
    stopUsageScanner()
    await vi.advanceTimersByTimeAsync(0)
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('coalesces write bursts and schedules a follow-up for changes during a scan', async () => {
    startUsageScanner()
    for (let i = 0; i < 20; i++) watcher.emit('all', 'change', '/transcripts/a.jsonl')
    await vi.advanceTimersByTimeAsync(400)
    expect(children).toHaveLength(1)
    expect(children[0]!.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'scan', dbPath: '/usage.db' }))
    const concurrent = scanUsage()
    watcher.emit('all', 'change', '/transcripts/b.jsonl')
    await vi.advanceTimersByTimeAsync(400)
    expect(children).toHaveLength(1)
    children[0]!.complete()
    await concurrent
    await vi.advanceTimersByTimeAsync(400)
    expect(children).toHaveLength(2)
    children[1]!.complete()
  })

  it('uses the current grace period when pruning after a long scan', async () => {
    const task = scanUsage()
    await vi.advanceTimersByTimeAsync(0)
    mocks.settings.usagePendingPruneAfter = Date.now() + 86_400_000
    children[0]!.complete()
    await task
    expect(children[0]!.postMessage).toHaveBeenLastCalledWith({ type: 'prune', cutoffMs: null })
  })

  it('reports worker failures and permits a later retry', async () => {
    const task = scanUsage()
    await vi.advanceTimersByTimeAsync(0)
    children[0]!.emit('exit', 1)
    await task
    expect(getUsageScanStatus()).toMatchObject({ running: false, lastError: expect.stringContaining('exited before finishing') })
    const retry = scanUsage()
    await vi.advanceTimersByTimeAsync(0)
    children[1]!.complete()
    await retry
    expect(getUsageScanStatus().lastError).toBeNull()
  })

  it('closes watchers, kills an active worker, and cancels scheduled work on stop', async () => {
    startUsageScanner()
    watcher.emit('all', 'change', '/transcripts/a.jsonl')
    await vi.advanceTimersByTimeAsync(400)
    stopUsageScanner()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(watcher.close).toHaveBeenCalled()
    expect(children[0]!.kill).toHaveBeenCalled()
    expect(children).toHaveLength(1)
  })
})
