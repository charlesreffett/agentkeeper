import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import {
  checkCompatibility,
  LOCK_FILE,
  openRawControl,
  processAlive,
  readRuntimeLock,
  readTokenFile,
  RUNTIME_METHODS,
  RuntimeClient,
  runtimeDirectory,
  RuntimeProtocolError,
  type DesktopLifetimeParams,
  type DesktopLifetimeResult,
  type LoggedEvent,
  type RuntimeConnectionState,
  type RuntimeEndpoint,
  type RuntimeLockInfo,
  type RuntimeStatusInfo,
  type RuntimeWork,
} from '@agentkeeper/runtime'
import { RUNTIME_ENV, RUNTIME_STDOUT, type RuntimeFatal } from './runtime/daemon-env'
import { RUNTIME_METHOD_CONTRACT } from '../shared/runtime-contract'
import { CLIENT_METHODS, type HostStatus, type RuntimeSnapshot } from '../shared/runtime-protocol'

export class RuntimeStartupError extends Error {
  override name = 'RuntimeStartupError'
  constructor(readonly fatal: RuntimeFatal) {
    super(fatal.detail)
  }
}

/** The user chose to quit rather than stop the runtime that is in the way. */
export class RuntimeKeptError extends Error {
  override name = 'RuntimeKeptError'
}

/** A runtime from an earlier run of the app that this app cannot simply use. */
export interface RuntimeConflict {
  /** `incompatible`: speaks another protocol. `outdated`: works, but lacks features. `unresponsive`: does not answer. */
  kind: 'incompatible' | 'outdated' | 'unresponsive'
  pid: number
  version: string
  /** Null when the runtime could not say. */
  work: RuntimeWork | null
}

/** `use`: go on with it, or keep waiting for an unresponsive one. */
export type ConflictChoice = 'use' | 'replace' | 'quit'

export interface RuntimeSupervisorOptions {
  /** agentkeeperd.js, next to the main bundle. */
  script: string
  electronBinary: string
  userData: string
  temp: string
  version: string
  packaged: boolean
  capabilities: string[]
  topics: string[]
  /** When the runtime's code was built; only set in development, where the version never changes. */
  builtAt?: number
  /** The setting, or false once the user asked to stop the runtime with the app. */
  keepRunning: () => boolean
  keepAwake: () => boolean
  /** Asks the user; never called for a runtime with nothing running. */
  onConflict: (conflict: RuntimeConflict) => Promise<ConflictChoice>
  onChanged: () => void
  onEvent: (event: LoggedEvent) => void
  onSnapshot: (snapshot: RuntimeSnapshot, seq: number, initial: boolean) => void
  onStatus: (status: HostStatus) => void
}

const READY_TIMEOUT_MS = 120_000
const STOP_TIMEOUT_MS = 8_000
const CRASH_WINDOW_MS = 60_000
const MAX_CRASHES_IN_WINDOW = 5
const ATTACH_TIMEOUT_MS = 20_000
const CURSOR_WRITE_MS = 5_000

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Null when it cannot be told, as on Windows. Guards against a stale lock whose pid now belongs to another program. */
function isRuntimeProcess(pid: number): boolean | null {
  if (process.platform === 'win32') return null
  try {
    return execFileSync('ps', ['-ww', '-p', String(pid), '-o', 'command='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).includes('agentkeeperd')
  } catch {
    return processAlive(pid) ? null : false
  }
}

function sameLock(a: RuntimeLockInfo, b: RuntimeLockInfo | null): boolean {
  return a.pid === b?.pid && a.startedAt === b.startedAt
}

/**
 * Starts the local runtime with this app's Electron binary in Node mode,
 * keeps one connection to it, and restarts it if it crashes. A runtime that
 * is already running for the data folder (per its lock file) is attached to
 * instead of started. Quitting stops the runtime unless `keepRunning()`.
 */
export class RuntimeSupervisor {
  readonly client: RuntimeClient
  private child: ChildProcess | null = null
  private stopping = false
  private connectedOnce = false
  private crashes: number[] = []
  private restartTimer: ReturnType<typeof setTimeout> | null = null
  /** Set while this app replaces a runtime, whose end is then no crash. */
  private replacing = false
  private lifetime: DesktopLifetimeResult | null = null
  private cursorTimer: ReturnType<typeof setTimeout> | null = null
  private readonly lockFile: string
  private readonly cursorFile: string
  private readonly dir: string

  constructor(private readonly options: RuntimeSupervisorOptions) {
    this.dir = runtimeDirectory(options.userData)
    this.lockFile = path.join(this.dir, LOCK_FILE)
    this.cursorFile = path.join(this.dir, 'desktop-cursor.json')
    this.client = new RuntimeClient({
      since: this.readCursor(),
      endpoint: () => this.endpoint(),
      client: { name: 'desktop', capabilities: options.capabilities },
      topics: options.topics,
      onEvent: (event) => {
        options.onEvent(event)
        this.cursorTimer ??= setTimeout(() => this.writeCursor(), CURSOR_WRITE_MS)
      },
      onSnapshot: (snapshot, seq) => options.onSnapshot(snapshot as RuntimeSnapshot, seq, !this.connectedOnce),
      onStateChange: (state, detail) => this.onConnectionState(state, detail?.error),
      backoff: { initialMs: 100, maxMs: 3_000 },
    })
    this.client.onNotification(CLIENT_METHODS.lifetimeChanged, () => { void this.updateLifetime() })
  }

  get pid(): number | null {
    return this.child?.pid ?? readRuntimeLock(this.lockFile)?.pid ?? null
  }

  /** What quitting does to the runtime; null until it answered. */
  get background(): DesktopLifetimeResult | null {
    return this.lifetime
  }

  async start(): Promise<void> {
    const lock = this.currentLock()
    if (lock) {
      console.log(`[runtime] attaching to the runtime that is already running for this data folder (pid ${lock.pid})`)
      await this.attach()
      return
    }
    await this.spawnRuntime()
    await this.client.start()
  }

  /** Tells the running runtime what the setting says now. */
  async updateLifetime(): Promise<void> {
    if (this.client.state !== 'connected') return
    const params: DesktopLifetimeParams = { keepRunning: this.options.keepRunning(), keepAwake: this.options.keepAwake(), pid: process.pid }
    try {
      this.lifetime = await this.client.request(RUNTIME_METHODS.lifetime, params, { timeoutMs: 5_000 }) as DesktopLifetimeResult
    } catch (error) {
      console.warn('[runtime] could not set the lifetime:', (error as Error).message)
      return
    }
    this.options.onChanged()
  }

  async work(): Promise<RuntimeWork | null> {
    const status = await this.client.request(RUNTIME_METHODS.status, undefined, { timeoutMs: 5_000 }).catch(() => null) as RuntimeStatusInfo | null
    return status?.work ?? null
  }

  /** Starts over after too many crashes. A restart already scheduled keeps its delay. */
  retry(): void {
    this.crashes = []
    if (this.child || this.restartTimer || readRuntimeLock(this.lockFile)) this.client.reconnectNow()
    else this.scheduleRestart('Restart requested.') // i18n-ignore: log detail
  }

  async stop(): Promise<void> {
    if (this.stopping) return
    this.stopping = true
    if (this.restartTimer) clearTimeout(this.restartTimer)
    const keepRunning = this.options.keepRunning()
    // The setting can be newer than what the runtime was last told.
    if (this.lifetime?.managed && this.lifetime.keepRunning !== keepRunning) await this.updateLifetime()
    const child = this.child
    if (keepRunning) {
      if (this.pid) console.log(`[runtime] leaving agentkeeperd running (pid ${this.pid})`)
    } else if (child && child.exitCode === null) {
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
      await this.client.call('runtime.shutdown', [], { timeoutMs: 2_000 }).catch(() => child.kill('SIGTERM'))
      const timer = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS)
      await exited
      clearTimeout(timer)
    } else if (this.lifetime?.managed) {
      const lock = readRuntimeLock(this.lockFile)
      if (lock) await this.stopAttached(lock)
    }
    this.client.stop()
    this.writeCursor()
  }

  /** The live lock, after dropping one whose pid now belongs to another program. */
  private currentLock(): RuntimeLockInfo | null {
    const lock = readRuntimeLock(this.lockFile)
    if (!lock || isRuntimeProcess(lock.pid) !== false) return lock
    if (sameLock(lock, readRuntimeLock(this.lockFile))) {
      console.warn(`[runtime] removing a stale lock: pid ${lock.pid} is not a runtime`)
      fs.rmSync(this.lockFile, { force: true })
    }
    return null
  }

  /** Connects to the runtime that holds the lock, or takes over from it when it is gone or in the way. */
  private async attach(): Promise<void> {
    let connected = this.client.start()
    connected.catch(() => {})
    for (;;) {
      const outcome = await this.attachOutcome(connected)
      if (outcome === 'connected') {
        await this.settleVersion()
        return
      }
      const lock = readRuntimeLock(this.lockFile)
      if (outcome === 'gone' || !lock) {
        await this.spawnRuntime()
      } else {
        const status = await this.rawStatus()
        // A runtime no desktop started has its own operator and its own way to upgrade.
        if (outcome === 'incompatible' && !status?.desktop) throw this.client.failureReason ?? new Error('incompatible runtime') // i18n-ignore: always has a reason
        if (outcome === 'unresponsive' && isRuntimeProcess(lock.pid) !== true) {
          throw new RuntimeStartupError({ kind: 'startup', detail: `The AgentKeeper runtime (pid ${lock.pid}) does not answer.` }) // i18n-ignore: shown inside the startup dialog
        }
        const work = status?.work ?? null
        const idle = work !== null && !work.sessions && !work.tasks
        const choice = idle ? 'replace' : await this.options.onConflict({ kind: outcome, pid: lock.pid, version: lock.version, work })
        if (choice === 'quit') throw new RuntimeKeptError()
        if (choice === 'use') continue
        await this.replace(lock)
      }
      this.client.reconnectNow()
      connected = this.client.start()
      connected.catch(() => {})
    }
  }

  private async attachOutcome(connected: Promise<void>): Promise<'connected' | 'gone' | 'incompatible' | 'unresponsive'> {
    const deadline = Date.now() + ATTACH_TIMEOUT_MS
    const result = connected.then(() => 'connected' as const, (error: unknown) => {
      if (error instanceof RuntimeProtocolError) return 'incompatible' as const
      throw error
    })
    for (;;) {
      const outcome = await Promise.race([result, delay(200)])
      if (outcome) return outcome
      if (!readRuntimeLock(this.lockFile)) return 'gone'
      if (Date.now() >= deadline) return 'unresponsive'
    }
  }

  /** After an update, the runtime an earlier version left behind makes way as soon as nothing runs in it. */
  private async settleVersion(): Promise<void> {
    const server = this.client.server
    const lock = readRuntimeLock(this.lockFile)
    if (!server || !lock) return
    const { outdated } = checkCompatibility(server, RUNTIME_METHOD_CONTRACT)
    const otherBuild = this.options.builtAt !== undefined && lock.startedAt < this.options.builtAt
    if (!outdated && !otherBuild && server.version === this.options.version) return
    const status = await this.rawStatus()
    if (!status?.desktop) return
    const work = status.work ?? null
    if (!work || work.sessions || work.tasks) {
      if (!outdated) return
      const choice = await this.options.onConflict({ kind: 'outdated', pid: server.pid, version: server.version, work })
      if (choice === 'quit') throw new RuntimeKeptError()
      if (choice === 'use') return
    }
    await this.replace(lock)
    this.client.reconnectNow()
    await this.client.start()
  }

  private async rawStatus(): Promise<RuntimeStatusInfo | null> {
    const endpoint = this.endpoint()
    if (!endpoint) return null
    try {
      const control = await openRawControl(endpoint)
      try {
        return await control.peer.request(RUNTIME_METHODS.status, undefined, { timeoutMs: 5_000 }) as RuntimeStatusInfo
      } finally {
        control.close()
      }
    } catch {
      return null
    }
  }

  private async replace(lock: RuntimeLockInfo): Promise<void> {
    console.log(`[runtime] replacing agentkeeperd ${lock.version} (pid ${lock.pid})`)
    this.replacing = true
    try {
      await this.stopAttached(lock)
      this.lifetime = null
      this.connectedOnce = false
      await this.spawnRuntime()
    } finally {
      this.replacing = false
    }
  }

  /** Stops a runtime that is not this process's child. */
  private async stopAttached(lock: RuntimeLockInfo): Promise<void> {
    const gone = async (timeoutMs: number) => {
      const deadline = Date.now() + timeoutMs
      while (processAlive(lock.pid) && sameLock(lock, readRuntimeLock(this.lockFile))) {
        if (Date.now() >= deadline) return false
        await delay(50)
      }
      return true
    }
    const endpoint = this.endpoint()
    const control = endpoint ? await openRawControl(endpoint, 2_000).catch(() => null) : null
    if (control) {
      await control.peer.request(RUNTIME_METHODS.shutdown, undefined, { timeoutMs: 2_000 }).catch(() => {})
      const stopped = await gone(STOP_TIMEOUT_MS)
      control.close()
      if (stopped) return
    }
    // Only a process known to be the runtime: it proved so just now, or its command line says so.
    if (!control && isRuntimeProcess(lock.pid) !== true) return
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      try { process.kill(lock.pid, signal) } catch { /* Already gone. */ }
      if (await gone(signal === 'SIGTERM' && !control ? STOP_TIMEOUT_MS : 2_000)) return
    }
  }

  private readCursor(): number {
    try {
      const { seq } = JSON.parse(fs.readFileSync(this.cursorFile, 'utf8')) as { seq?: unknown }
      return Number.isInteger(seq) && (seq as number) > 0 ? seq as number : 0
    } catch {
      return 0
    }
  }

  private writeCursor(): void {
    if (this.cursorTimer) clearTimeout(this.cursorTimer)
    this.cursorTimer = null
    try {
      fs.writeFileSync(this.cursorFile, JSON.stringify({ seq: this.client.lastSeq }), { mode: 0o600 })
    } catch (error) {
      console.warn('[runtime] could not save the event position:', (error as Error).message)
    }
  }

  private endpoint(): RuntimeEndpoint | null {
    const lock = readRuntimeLock(this.lockFile)
    if (!lock) return null
    try {
      return { socketPath: lock.socketPath, token: readTokenFile(this.dir) }
    } catch {
      return null
    }
  }

  private onConnectionState(state: RuntimeConnectionState, error?: Error): void {
    if (state === 'connected') {
      void this.updateLifetime()
      if (this.connectedOnce) this.options.onStatus({ state: 'connected' })
      this.connectedOnce = true
      return
    }
    if (state !== 'disconnected' || this.stopping || this.replacing || !this.connectedOnce) return
    this.options.onStatus({ state: 'reconnecting', ...(error ? { error: error.message } : {}) })
    // A runtime this app attached to, rather than started, has no exit event
    // to watch; when its lock is gone, start a new one.
    if (!this.child && !this.restartTimer && !readRuntimeLock(this.lockFile)) this.scheduleRestart('The AgentKeeper runtime stopped.') // i18n-ignore: log detail
  }

  private spawnRuntime(): Promise<void> {
    const { options } = this
    const child = spawn(options.electronBinary, [options.script], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        [RUNTIME_ENV.userData]: options.userData,
        [RUNTIME_ENV.temp]: options.temp,
        [RUNTIME_ENV.version]: options.version,
        [RUNTIME_ENV.packaged]: options.packaged ? '1' : '0',
        [RUNTIME_ENV.exitWithParent]: '1',
        [RUNTIME_ENV.keepRunning]: options.keepRunning() ? '1' : '0',
        [RUNTIME_ENV.localDesktop]: '1',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      // Out of this process's group and job object, which end with it. Without keepRunning the closed stdin ends the runtime.
      detached: true,
      windowsHide: true,
    })
    this.child = child
    console.log(`[runtime] started agentkeeperd (pid ${child.pid})`)
    return new Promise<void>((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        settled = true
        reject(new RuntimeStartupError({ kind: 'startup', detail: 'The AgentKeeper runtime did not start in time.' })) // i18n-ignore: replaced by the startup dialog
      }, READY_TIMEOUT_MS)
      let fatal: RuntimeFatal | null = null
      readline.createInterface({ input: child.stdout! }).on('line', (line) => {
        if (line.startsWith(RUNTIME_STDOUT.ready)) {
          if (!settled) { settled = true; clearTimeout(timer); resolve() }
        } else if (line.startsWith(RUNTIME_STDOUT.fatal)) {
          try { fatal = JSON.parse(line.slice(RUNTIME_STDOUT.fatal.length)) as RuntimeFatal } catch { /* reported by the exit below */ }
        } else {
          console.log(line)
        }
      })
      readline.createInterface({ input: child.stderr! }).on('line', (line) => console.error(line))
      // Not reading stdin is how the runtime notices this process is gone.
      child.stdin!.on('error', () => {})
      child.once('exit', (code, signal) => {
        if (this.child === child) this.child = null
        const detail = fatal?.detail ?? `agentkeeperd exited (${signal ?? code})`
        if (!settled) {
          settled = true
          clearTimeout(timer)
          reject(new RuntimeStartupError(fatal ?? { kind: 'startup', detail }))
          return
        }
        if (this.stopping) return
        console.error(`[runtime] ${detail}; restarting`)
        this.scheduleRestart(detail)
      })
    })
  }

  private scheduleRestart(reason: string): void {
    const now = Date.now()
    this.crashes = [...this.crashes.filter((at) => now - at < CRASH_WINDOW_MS), now]
    if (this.crashes.length > MAX_CRASHES_IN_WINDOW) {
      this.options.onStatus({ state: 'failed', error: reason })
      return
    }
    this.options.onStatus({ state: 'restarting', error: reason })
    const delay = Math.min(10_000, 250 * 2 ** (this.crashes.length - 1))
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      if (this.stopping || readRuntimeLock(this.lockFile)) return
      this.spawnRuntime()
        .then(() => this.client.reconnectNow())
        .catch((error: unknown) => {
          console.error('[runtime] restart failed:', error)
          if (!this.stopping) this.scheduleRestart(error instanceof Error ? error.message : String(error))
        })
    }, delay)
  }
}
