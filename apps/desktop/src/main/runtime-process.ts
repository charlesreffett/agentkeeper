import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import readline from 'node:readline'
import {
  LOCK_FILE,
  readRuntimeLock,
  readTokenFile,
  RuntimeClient,
  runtimeDirectory,
  type LoggedEvent,
  type RuntimeConnectionState,
  type RuntimeEndpoint,
} from '@agentkeeper/runtime'
import { RUNTIME_ENV, RUNTIME_STDOUT, type RuntimeFatal } from './runtime/daemon-env'
import type { RuntimeSnapshot, RuntimeStatus } from '../shared/runtime-protocol'

export class RuntimeStartupError extends Error {
  override name = 'RuntimeStartupError'
  constructor(readonly fatal: RuntimeFatal) {
    super(fatal.detail)
  }
}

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
  onEvent: (event: LoggedEvent) => void
  onSnapshot: (snapshot: RuntimeSnapshot, seq: number, initial: boolean) => void
  onStatus: (status: RuntimeStatus) => void
}

const READY_TIMEOUT_MS = 120_000
const STOP_TIMEOUT_MS = 8_000
const CRASH_WINDOW_MS = 60_000
const MAX_CRASHES_IN_WINDOW = 5

/**
 * Starts the local runtime with this app's Electron binary in Node mode,
 * keeps one connection to it, and restarts it if it crashes. A runtime that
 * is already running for the data folder (per its lock file) is attached to
 * instead of started.
 */
export class RuntimeSupervisor {
  readonly client: RuntimeClient
  private child: ChildProcess | null = null
  private stopping = false
  private connectedOnce = false
  private crashes: number[] = []
  private restartTimer: ReturnType<typeof setTimeout> | null = null
  private readonly lockFile: string
  private readonly dir: string

  constructor(private readonly options: RuntimeSupervisorOptions) {
    this.dir = runtimeDirectory(options.userData)
    this.lockFile = path.join(this.dir, LOCK_FILE)
    this.client = new RuntimeClient({
      endpoint: () => this.endpoint(),
      client: { name: 'desktop', capabilities: options.capabilities },
      topics: options.topics,
      onEvent: options.onEvent,
      onSnapshot: (snapshot, seq) => options.onSnapshot(snapshot as RuntimeSnapshot, seq, !this.connectedOnce),
      onStateChange: (state, detail) => this.onConnectionState(state, detail?.error),
      backoff: { initialMs: 100, maxMs: 3_000 },
    })
  }

  get pid(): number | null {
    return this.child?.pid ?? readRuntimeLock(this.lockFile)?.pid ?? null
  }

  async start(): Promise<void> {
    if (!readRuntimeLock(this.lockFile)) await this.spawnRuntime()
    else console.log('[runtime] attaching to the runtime that is already running for this data folder')
    await this.client.start()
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
    const child = this.child
    if (child && child.exitCode === null) {
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
      await this.client.call('runtime.shutdown', [], { timeoutMs: 2_000 }).catch(() => child.kill('SIGTERM'))
      const timer = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS)
      await exited
      clearTimeout(timer)
    }
    this.client.stop()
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
      if (this.connectedOnce) this.options.onStatus({ state: 'connected' })
      this.connectedOnce = true
      return
    }
    if (state !== 'disconnected' || this.stopping || !this.connectedOnce) return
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
        [RUNTIME_ENV.localDesktop]: '1',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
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
