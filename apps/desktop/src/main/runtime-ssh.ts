import {
  BridgeFailedError,
  dialStdioBridge,
  RuntimeClient,
  RuntimePermanentError,
  type BridgeReady,
  type DialedRuntime,
  type LoggedEvent,
  type RuntimeConnectionState,
} from '@agentkeeper/runtime'
import { dialNetwork } from './runtime-network'
import { isRuntimeInstanceId } from './runtime/instance-id'
import { environmentsDir, environmentSshOptions } from './environments/ssh'
import { managedCommand } from './runtime-install'
import { runtimeInfo, runtimePaths } from './runtime/environment'
import { failedStep, SSH_AUTH, SSH_HOST_KEY } from './connection-steps'
import type { ConnectionProblem, ConnectionStep, RuntimeFailureKind, SshConnectionInput } from '../shared/ipc-contract'
import type { HostStatus, RuntimeSnapshot } from '../shared/runtime-protocol'

export type SshConnection = SshConnectionInput

export interface SshRuntimeOptions {
  networkKey?: (id: string) => import('./runtime-network').NetworkCredential
  connection: SshConnection & { instanceId?: string }
  capabilities: string[]
  topics: string[]
  onEvent: (event: LoggedEvent) => void
  onSnapshot: (snapshot: RuntimeSnapshot, seq: number, initial: boolean) => void
  onStatus: (status: HostStatus) => void
  /** `problems` changed. */
  onChanged?: () => void
  /** Test seam: the program to run instead of the system `ssh`. */
  sshCommand?: string
  /** Test seam. */
  backoff?: { initialMs: number; maxMs: number }
  /** Test seam: when a connection on a backup route first looks for a better one. */
  routeCheckMs?: number
}

/**
 * The argument list for the system ssh, so ~/.ssh/config, the agent, and
 * known_hosts all apply. `--` ends ssh's options; the target and command
 * were validated when the setting was saved, and ssh joins the remote
 * command with spaces for the remote shell.
 */
export function sshArgs(connection: SshConnection, environmentsRoot?: string): string[] {
  const { environment } = connection
  return [
    '-T',
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=30',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
    // A disposable environment trusts its pinned key only, never the user's known_hosts.
    ...(environment ? environmentSshOptions(environmentsRoot ?? environmentsDir(runtimePaths().userData), environment.id, environment.identity) : []),
    '--',
    connection.target,
    ...(connection.managedInstall && !environment && !connection.remoteCommand
      ? [managedCommand(runtimeInfo().version, connection.profile)]
      : [connection.remoteCommand || 'agentkeeperd',
    'connect',
    '--stdio',
    ...(connection.profile ? ['--profile', connection.profile] : [])]),
  ]
}

const NOT_INSTALLED = /command not found|not found$|No such file or directory/im

/**
 * Tells failures only a person can fix from outages. A missing command stops
 * the retries only on a first connection: later it means an install is being
 * replaced, and the command is about to come back.
 */
export function classifySshFailure(error: unknown, connectedBefore: boolean): unknown {
  if (!(error instanceof BridgeFailedError) || error.code !== 'exited') return error
  if (error.exitCode === 255) {
    if (SSH_HOST_KEY.test(error.message)) return new RuntimePermanentError(error.message, 'host-key')
    if (SSH_AUTH.test(error.message)) return new RuntimePermanentError(error.message, 'auth')
  }
  if (error.exitCode === 127 && NOT_INSTALLED.test(error.message) && !connectedBefore) return new RuntimePermanentError(error.message, 'not-installed')
  return error
}

// A booting environment can refuse the key, or lack its home folder, for a moment.
const ENVIRONMENT_REFUSALS = 6
// Unlike a server, an environment may be gone for good. With the backoff below
// this is 10 to 20 minutes; counting attempts leaves out time spent asleep.
const ENVIRONMENT_ATTEMPTS = 25

const ROUTE_CHECK_MS = 60_000
const MAX_ROUTE_CHECK_MS = 16 * 60_000
// A better route that failed this soon after a switch is not worth moving back to yet.
const ROUTE_COOLDOWN_MS = 5 * 60_000
// Refusals by one route that say nothing about the others.
const ROUTE_REFUSALS: ReadonlySet<RuntimeFailureKind> = new Set(['auth', 'host-key', 'not-installed'])

/** A runtime on another machine (or another account), reached through `ssh … agentkeeperd connect --stdio`. */
export class SshRuntime {
  readonly client: RuntimeClient
  private connectedOnce = false
  /** While start() waits, its caller reports the outcome. */
  activeTarget?: string
  private readonly targets: string[]
  private nextTarget = 0
  /** Routes not to ask again until a connection, a retry, or waking: another login attempt could prompt the user's key agent. */
  private readonly refused = new Set<string>()
  private readonly failedRoutes = new Map<string, ConnectionProblem>()
  /** The route whose stream is open but whose runtime has not answered yet. */
  private greeting: string | null = null
  private routeTimer: ReturnType<typeof setTimeout> | null = null
  private routeFailures = 0
  private checkingRoutes = false
  private switchedAt = 0
  private starting = true
  private ready: BridgeReady | null = null
  private lastError: string | null = null
  private failedDials = 0
  private refusals = 0

  constructor(private readonly options: SshRuntimeOptions) {
    const { connection } = options
    let expected = connection.instanceId
    const targets = this.targets = [connection.target]
    if (expected && !connection.environment && connection.alternateTargets) targets.push(...connection.alternateTargets)
    this.client = new RuntimeClient({
      validateHello: ({ instance }) => {
        if (expected && instance?.instanceId !== expected) {
          throw new RuntimePermanentError(`Unexpected runtime identity at ${this.activeTarget}`, 'identity-changed') // i18n-ignore: SSH diagnosis
        }
        if (isRuntimeInstanceId(instance?.instanceId)) expected = instance.instanceId
      },
      dial: async () => {
        // One route per retry so each has its own timeout and cancellation.
        const target = this.takeTarget()
        const dialed = await this.dial(target, expected).catch((error: unknown) => {
          const failure = target.startsWith('https://') ? error : this.classify(error)
          this.record(target, failure, failedStep(error))
          throw this.refusedElsewhere(target, failure) ? failure : new Error((failure as Error).message)
        })
        this.greeting = target
        this.activeTarget = target
        this.ready = dialed.ready
        return dialed
      },
      client: { name: 'desktop', capabilities: options.capabilities },
      topics: options.topics,
      onEvent: options.onEvent,
      onSnapshot: (snapshot, seq) => options.onSnapshot(snapshot as RuntimeSnapshot, seq, !this.connectedOnce),
      onStateChange: (state, detail) => this.onState(state, detail?.error),
      // A remote host that is down stays down for a while; don't hammer it.
      backoff: options.backoff ?? { initialMs: 500, maxMs: 30_000 },
      attemptTimeoutMs: connection.managedInstall ? 230_000 : 90_000,
      waitForConnectionMs: 30_000,
      heartbeat: { intervalMs: 30_000, timeoutMs: 30_000 },
    })
  }

  private async dial(target: string, instanceId = this.options.connection.instanceId): Promise<DialedRuntime & { ready: BridgeReady | null }> {
    const { connection, networkKey, sshCommand } = this.options
    if (target.startsWith('https://')) {
      if (!instanceId || !networkKey) throw new RuntimePermanentError('Pair this desktop first.', 'auth') // i18n-ignore: protocol
      return { ...await dialNetwork(target, networkKey(instanceId)), ready: null }
    }
    return dialStdioBridge({
      command: sshCommand ?? 'ssh',
      args: sshArgs({ ...connection, target }),
      timeoutMs: connection.managedInstall ? 220_000 : 60_000,
      onStderr: (line) => console.warn(`[runtime-ssh] ${line}`),
    })
  }

  private takeTarget(): string {
    const { targets, refused } = this
    if (targets.every((target) => refused.has(target))) refused.clear()
    while (refused.has(targets[this.nextTarget]!)) this.nextTarget = (this.nextTarget + 1) % targets.length
    const target = targets[this.nextTarget]!
    this.nextTarget = (this.nextTarget + 1) % targets.length
    return target
  }

  /** Whether a failure stands: a route's refusal ends the attempts only once every other route refused too. */
  private refusedElsewhere(target: string, failure: unknown): boolean {
    if (!(failure instanceof RuntimePermanentError) || !ROUTE_REFUSALS.has(failure.kind)) return true
    this.refused.add(target)
    return this.targets.every((other) => this.refused.has(other))
  }

  private record(target: string, error: unknown, step: ConnectionStep | undefined): void {
    this.failedRoutes.set(target, {
      target,
      ...(step ? { step } : {}),
      ...(error instanceof RuntimePermanentError ? { failure: error.kind } : {}),
      error: error instanceof Error ? error.message : String(error),
    })
    this.options.onChanged?.()
  }

  /** Keeps only what explains why a better route is not in use. */
  private settleRoutes(): void {
    for (const target of this.targets.slice(Math.max(0, this.targets.indexOf(this.activeTarget ?? '')))) this.failedRoutes.delete(target)
  }

  get problems(): ConnectionProblem[] {
    return this.targets.flatMap((target) => this.failedRoutes.get(target) ?? [])
  }

  get pid(): number | null {
    return this.ready?.pid ?? null
  }

  get bridge(): BridgeReady | null {
    return this.ready
  }

  get error(): string | null {
    return this.lastError
  }

  /** Resolves once connected, or after `timeoutMs` while it keeps retrying in the background. */
  async start(timeoutMs = 20_000): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs) })
    try {
      return await Promise.race([this.client.start().then(() => true), timeout])
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      return false
    } finally {
      this.starting = false
      clearTimeout(timer)
    }
  }

  /** After sleep the computer is often on another network, so a better route may be back. */
  wake(): void {
    this.refused.clear()
    this.client.wake()
    this.routeFailures = 0
    if (this.client.state === 'connected') this.scheduleRouteCheck(Math.min(5_000, this.options.routeCheckMs ?? ROUTE_CHECK_MS))
  }

  retry(): void {
    this.refused.clear()
    this.nextTarget = 0
    this.failedDials = 0
    this.refusals = 0
    this.client.reconnectNow()
  }

  async stop(): Promise<void> {
    this.cancelRouteCheck()
    this.client.stop()
  }

  private cancelRouteCheck(): void {
    if (this.routeTimer) clearTimeout(this.routeTimer)
    this.routeTimer = null
  }

  private scheduleRouteCheck(delayMs: number): void {
    this.cancelRouteCheck()
    if (this.targets.indexOf(this.activeTarget ?? '') < 1) return
    this.routeTimer = setTimeout(() => { void this.checkRoutes() }, delayMs)
    this.routeTimer.unref?.()
  }

  /** Moves a connection on a backup route to the first better one that works, without dropping it first. */
  private async checkRoutes(): Promise<void> {
    const { client } = this
    const { generation } = client
    const first = this.options.routeCheckMs ?? ROUTE_CHECK_MS
    if (this.checkingRoutes || client.state !== 'connected') return
    if (!client.idle) return this.scheduleRouteCheck(first)
    this.checkingRoutes = true
    let hopeful = false
    let busy = false
    try {
      for (const target of this.targets.slice(0, this.targets.indexOf(this.activeTarget ?? ''))) {
        let opened = false
        try {
          const dialed = await this.dial(target)
          opened = true
          if (client.state !== 'connected' || client.generation !== generation) { dialed.close(); return }
          if (!await client.switchTo(dialed)) {
            busy = true
            if (this.failedRoutes.delete(target)) this.options.onChanged?.()
            break
          }
          this.activeTarget = target
          this.ready = dialed.ready
          this.switchedAt = Date.now()
          this.settleRoutes()
          this.routeFailures = 0
          console.log(`[runtime-ssh] moved to the preferred route ${target}`)
          this.options.onStatus({ state: 'connected' })
          return
        } catch (error) {
          // Asking again about a refused login could prompt the user's key agent forever.
          const failure = classifySshFailure(error, true)
          if (client.state === 'connected') this.record(target, failure, opened ? 'handshake' : failedStep(error))
          if (!(failure instanceof RuntimePermanentError)) hopeful = true
          else console.warn(`[runtime-ssh] not using ${target}: ${failure.message}`)
        }
      }
    } finally {
      this.checkingRoutes = false
      if (client.state === 'connected') {
        if (busy) this.scheduleRouteCheck(first)
        else if (hopeful) this.scheduleRouteCheck(Math.min(MAX_ROUTE_CHECK_MS, first * 2 ** ++this.routeFailures))
      }
    }
  }

  private classify(error: unknown): unknown {
    const failure = classifySshFailure(error, this.connectedOnce)
    if (!this.options.connection.environment) return failure
    this.failedDials++
    if (failure instanceof RuntimePermanentError) {
      return failure.kind !== 'host-key' && ++this.refusals < ENVIRONMENT_REFUSALS ? error : failure
    }
    this.refusals = 0
    return this.failedDials < ENVIRONMENT_ATTEMPTS ? failure : new RuntimePermanentError(error instanceof Error ? error.message : String(error), 'environment-stopped')
  }

  private onState(state: RuntimeConnectionState, error?: Error): void {
    if (error) this.lastError = error.message
    this.cancelRouteCheck()
    const greeting = this.greeting
    if (state !== 'connecting') this.greeting = null
    if (greeting && error && state !== 'connected') this.record(greeting, error, 'handshake')
    if (state === 'connected') {
      this.refused.clear()
      this.settleRoutes()
      this.routeFailures = 0
      const first = this.options.routeCheckMs ?? ROUTE_CHECK_MS
      this.scheduleRouteCheck(Date.now() - this.switchedAt < ROUTE_COOLDOWN_MS ? Math.max(first, ROUTE_COOLDOWN_MS) : first)
      this.nextTarget = 0
      this.lastError = null
      this.connectedOnce = true
      this.failedDials = 0
      this.refusals = 0
      if (!this.starting) this.options.onStatus({ state: 'connected' })
    } else if (state === 'failed') {
      const failure = error instanceof RuntimePermanentError ? error.kind : undefined
      this.options.onStatus({ state: 'failed', ...(error ? { error: error.message } : {}), ...(failure ? { failure } : {}) })
    } else if (state === 'disconnected' && !this.starting) {
      this.options.onStatus({ state: 'reconnecting', ...(error ? { error: error.message } : {}) })
    }
  }
}
