import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { BrowserWindow } from 'electron'
import type { HarnessAdapter } from '@agentkeeper/core'
import { IPC_CHANNELS, type HarnessUpdateResult, type HarnessUpdatesSnapshot, type HarnessVersionState } from '../shared/ipc-contract'
import { harnessRegistry } from './harness/index'
import { executableSearchDirs, findExecutable } from './harness/bin'
import {
  compareVersions, defaultDetectDeps, detectInstall, fetchNpmLatest, latestLookupKey,
  parseBrewLatest, parseVersion, type InstallPlan,
} from './harness/maintenance'
import { invalidateCapabilities } from './capabilities'
import { invalidateAvailableModels, refreshAvailableModels } from './models'
import { settingsStore } from './settings'
import { t } from './translate'

const execFileAsync = promisify(execFile)

const LATEST_TTL_MS = 60 * 60_000
const FAILED_LOOKUP_TTL_MS = 60_000
const AUTO_CHECK_INTERVAL_MS = 4 * 60 * 60_000
const FIRST_CHECK_DELAY_MS = 20_000
const VERSION_TIMEOUT_MS = 15_000
const UPDATE_TIMEOUT_MS = 10 * 60_000
const OUTPUT_TAIL_CHARS = 8_000

interface LatestEntry { version: string | null; error: string | null; expiresAt: number }

const states = new Map<string, HarnessVersionState>()
const plans = new Map<string, { binary: string; plan: InstallPlan }>()
const latestCache = new Map<string, LatestEntry>()
const updating = new Set<string>()
let updateQueue: Promise<void> = Promise.resolve()
let checkInFlight: Promise<void> | null = null
let initialized = false
const listeners = new Set<(snapshot: HarnessUpdatesSnapshot) => void>()

/** Out-of-window consumers (the companion server) follow state changes here. */
export function subscribeHarnessUpdates(listener: (snapshot: HarnessUpdatesSnapshot) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** GUI launches inherit launchd's minimal PATH; package-manager shims and
 *  `#!/usr/bin/env node` scripts need the user's install locations. */
function childEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  return { ...process.env, PATH: executableSearchDirs().join(path.delimiter), ...extra }
}

function maintained(): HarnessAdapter[] {
  return harnessRegistry.list().filter((adapter) => adapter.maintenance)
}

function snapshot(): HarnessUpdatesSnapshot {
  return {
    harnesses: maintained().map((adapter) => states.get(adapter.id) ?? emptyState(adapter)),
    autoCheck: settingsStore.get().harnessUpdateChecks,
  }
}

function emptyState(adapter: HarnessAdapter): HarnessVersionState {
  return {
    harnessId: adapter.id, harnessName: adapter.name, status: 'unknown', activity: 'idle',
    currentVersion: null, latestVersion: null, source: 'unknown', binaryPath: null,
    updateCommand: null, canUpdate: false, checkedAt: null, checkError: null, lastResult: null,
  }
}

function broadcast(): void {
  const payload = snapshot()
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.harnessUpdatesStateChanged, payload)
  }
  for (const listener of listeners) listener(payload)
}

function patch(adapter: HarnessAdapter, next: Partial<HarnessVersionState>): HarnessVersionState {
  const state = { ...(states.get(adapter.id) ?? emptyState(adapter)), ...next }
  states.set(adapter.id, state)
  broadcast()
  return state
}

async function readInstalledVersion(binary: string): Promise<string | null> {
  const { stdout, stderr } = await execFileAsync(binary, ['--version'], { timeout: VERSION_TIMEOUT_MS, env: childEnv() })
  return parseVersion(stdout) ?? parseVersion(stderr)
}

async function lookupLatest(adapter: HarnessAdapter, plan: InstallPlan): Promise<string | null> {
  const lookup = plan.latest
  switch (lookup.kind) {
    case 'npm': return fetchNpmLatest(lookup.pkg)
    case 'self': return (await adapter.maintenance!.latestSelfVersion?.()) ?? null
    case 'brew': {
      const args = ['info', '--json=v2', ...(lookup.cask ? ['--cask'] : []), lookup.name]
      const { stdout } = await execFileAsync(lookup.brew, args, { timeout: 30_000, env: childEnv({ HOMEBREW_NO_AUTO_UPDATE: '1' }) })
      return parseBrewLatest(stdout, lookup.cask)
    }
    case 'none': return null
  }
}

async function cachedLatest(adapter: HarnessAdapter, plan: InstallPlan, fresh: boolean): Promise<LatestEntry> {
  const key = latestLookupKey(plan.latest, adapter.id)
  const cached = latestCache.get(key)
  if (!fresh && cached && cached.expiresAt > Date.now()) return cached
  let entry: LatestEntry
  try {
    entry = { version: await lookupLatest(adapter, plan), error: null, expiresAt: Date.now() + LATEST_TTL_MS }
  } catch (error) {
    // Keep the last known release through a network blip so a known update
    // doesn't flicker out of the UI.
    entry = {
      version: cached?.version ?? null,
      error: error instanceof Error ? error.message : String(error),
      expiresAt: Date.now() + FAILED_LOOKUP_TTL_MS,
    }
  }
  latestCache.set(key, entry)
  return entry
}

async function resolveHarness(adapter: HarnessAdapter, options: { network: boolean; fresh: boolean }): Promise<HarnessVersionState> {
  const maintenance = adapter.maintenance!
  const binary = maintenance.binary()
  if (!binary) {
    plans.delete(adapter.id)
    return patch(adapter, {
      status: 'missing', currentVersion: null, latestVersion: null, binaryPath: null,
      updateCommand: null, canUpdate: false, source: 'unknown', checkedAt: Date.now(), checkError: null,
    })
  }
  let realPath = binary
  try { realPath = fs.realpathSync(binary) } catch { /* keep the unresolved path */ }
  const plan = detectInstall(realPath, binary, maintenance, defaultDetectDeps(findExecutable))
  plans.set(adapter.id, { binary, plan })

  const currentVersion = await readInstalledVersion(binary).catch(() => null)
  const latest = options.network
    ? await cachedLatest(adapter, plan, options.fresh)
    : latestCache.get(latestLookupKey(plan.latest, adapter.id)) ?? { version: null, error: null }
  const status: HarnessVersionState['status'] = currentVersion && latest.version
    ? compareVersions(latest.version, currentVersion) > 0 ? 'outdated' : 'current'
    : 'unknown'
  return patch(adapter, {
    status, currentVersion, latestVersion: latest.version, source: plan.source,
    binaryPath: realPath, updateCommand: plan.command, canUpdate: plan.executable !== null,
    checkedAt: Date.now(), checkError: latest.error,
  })
}

async function checkAll(options: { network: boolean; fresh: boolean }): Promise<void> {
  if (checkInFlight) return checkInFlight
  checkInFlight = (async () => {
    const adapters = maintained().filter((adapter) => !updating.has(adapter.id))
    for (const adapter of adapters) patch(adapter, { activity: 'checking' })
    await Promise.all(adapters.map(async (adapter) => {
      try {
        await resolveHarness(adapter, options)
      } catch (error) {
        patch(adapter, { checkError: error instanceof Error ? error.message : String(error) })
      } finally {
        if (states.get(adapter.id)?.activity === 'checking') patch(adapter, { activity: 'idle' })
      }
    }))
  })().finally(() => { checkInFlight = null })
  return checkInFlight
}

export function getHarnessUpdatesState(): HarnessUpdatesSnapshot {
  // First read resolves local versions; the network waits for the scheduled
  // check (or an explicit one) so opening Settings never phones home on its own.
  if (states.size === 0 && !checkInFlight) void checkAll({ network: false, fresh: false })
  return snapshot()
}

export async function checkHarnessUpdates(): Promise<HarnessUpdatesSnapshot> {
  await checkAll({ network: true, fresh: true })
  return snapshot()
}

function runUpdater(executable: string, args: string[], env?: Record<string, string>): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    // Updaters must never wait on a prompt nobody can answer.
    const child = spawn(executable, args, { env: childEnv({ CI: '1', ...env }), stdio: ['ignore', 'pipe', 'pipe'], timeout: UPDATE_TIMEOUT_MS })
    let output = ''
    const collect = (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-OUTPUT_TAIL_CHARS)
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    child.once('error', reject)
    child.once('close', (code) => resolve({ code, output }))
  })
}

export async function updateHarness(harnessId: string): Promise<HarnessVersionState> {
  const adapter = harnessRegistry.get(harnessId)
  if (!adapter?.maintenance) throw new Error(t('errors.harnessUpdates.harnessCanTBeUpdatedFrom', { harnessId }))
  if (updating.has(harnessId)) throw new Error(t('errors.harnessUpdates.isAlreadyUpdating', { name: adapter.name }))
  updating.add(harnessId)
  patch(adapter, { activity: 'updating' })
  // Global installs share package managers that don't tolerate concurrent
  // runs, and the phone can request several updates at once.
  const turn = updateQueue.then(() => undefined)
  let release!: () => void
  updateQueue = new Promise<void>((resolve) => { release = resolve })
  try {
    await turn
    if (checkInFlight) await checkInFlight
    const resolved = plans.get(harnessId) ? states.get(harnessId)! : await resolveHarness(adapter, { network: false, fresh: false })
    const entry = plans.get(harnessId)
    if (!entry || !entry.plan.executable) {
      throw new Error(resolved.updateCommand
        ? t('errors.harnessUpdates.runInTerminal', { name: adapter.name, command: resolved.updateCommand })
        : t('errors.harnessUpdates.unknownInstaller', { name: adapter.name }))
    }
    const fromVersion = resolved.currentVersion

    let result: HarnessUpdateResult
    try {
      const { code, output } = await runUpdater(entry.plan.executable, entry.plan.args, entry.plan.env)
      const toVersion = await readInstalledVersion(entry.binary).catch(() => null)
      const changed = toVersion !== null && toVersion !== fromVersion
      result = code === 0
        ? {
            outcome: changed ? 'updated' : 'unchanged', fromVersion, toVersion,
            message: changed ? t('errors.harnessUpdates.updatedTo', { version: toVersion }) : t('errors.harnessUpdates.stillOn', { version: toVersion ?? fromVersion ?? t('errors.harnessUpdates.sameVersion') }),
            output: changed ? null : output.trim() || null, finishedAt: Date.now(),
          }
        : {
            outcome: 'failed', fromVersion, toVersion,
            message: code === null ? t('errors.harnessUpdates.exitedSignal', { command: entry.plan.command }) : t('errors.harnessUpdates.exitedCode', { command: entry.plan.command, code }),
            output: output.trim() || null, finishedAt: Date.now(),
          }
      if (changed) {
        invalidateCapabilities(harnessId)
        invalidateAvailableModels(harnessId)
        void refreshAvailableModels(harnessId).catch(() => undefined)
        adapter.onBinaryUpdated?.()
      }
    } catch (error) {
      result = {
        outcome: 'failed', fromVersion, toVersion: null,
        message: error instanceof Error ? error.message : String(error), output: null, finishedAt: Date.now(),
      }
    }
    patch(adapter, { lastResult: result })
    await resolveHarness(adapter, { network: true, fresh: false }).catch(() => undefined)
    return patch(adapter, { activity: 'idle' })
  } finally {
    updating.delete(harnessId)
    release()
    if (states.get(harnessId)?.activity === 'updating') patch(adapter, { activity: 'idle' })
  }
}

export function initializeHarnessUpdates(): void {
  if (initialized) return
  initialized = true
  const autoCheck = () => {
    void checkAll({ network: settingsStore.get().harnessUpdateChecks, fresh: false })
  }
  setTimeout(autoCheck, FIRST_CHECK_DELAY_MS)
  setInterval(autoCheck, AUTO_CHECK_INTERVAL_MS)
}

/** Binary overrides or the auto-check toggle changed: re-resolve installs. */
export function onHarnessUpdateSettingsChanged(): void {
  broadcast()
  void checkAll({ network: settingsStore.get().harnessUpdateChecks, fresh: false })
}
