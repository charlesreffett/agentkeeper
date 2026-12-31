import {
  BridgeFailedError,
  dialStdioBridge,
  RuntimeClient,
  RuntimePermanentError,
  type BridgeReady,
  type LoggedEvent,
  type RuntimeConnectionState,
} from '@agentkeeper/runtime'
import { dialNetwork } from './runtime-network'
import { isRuntimeInstanceId } from './runtime/instance-id'
import { environmentsDir, environmentSshOptions } from './environments/ssh'
import { managedCommand } from './runtime-install'
import { runtimeInfo, runtimePaths } from './runtime/environment'
import type { SshConnectionInput } from '../shared/ipc-contract'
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
  /** Test seam: the program to run instead of the system `ssh`. */
  sshCommand?: string
  /** Test seam. */
  backoff?: { initialMs: number; maxMs: number }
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

const HOST_KEY = /Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/i
const AUTH = /Permission denied \([\w,-]+\)|Too many authentication failures|No supported authentication methods/i
const NOT_INSTALLED = /command not found|not found$|No such file or directory/im

/**
 * Tells failures only a person can fix from outages. A missing command stops
 * the retries only on a first connection: later it means an install is being
 * replaced, and the command is about to come back.
 */
export function classifySshFailure(error: unknown, connectedBefore: boolean): unknown {
  if (!(error instanceof BridgeFailedError) || error.code !== 'exited') return error
  if (error.exitCode === 255) {
    if (HOST_KEY.test(error.message)) return new RuntimePermanentError(error.message, 'host-key')
    if (AUTH.test(error.message)) return new RuntimePermanentError(error.message, 'auth')
  }
  if (error.exitCode === 127 && NOT_INSTALLED.test(error.message) && !connectedBefore) return new RuntimePermanentError(error.message, 'not-installed')
  return error
}

// A booting environment can refuse the key, or lack its home folder, for a moment.
const ENVIRONMENT_REFUSALS = 6
// Unlike a server, an environment may be gone for good. With the backoff below
// this is 10 to 20 minutes; counting attempts leaves out time spent asleep.
const ENVIRONMENT_ATTEMPTS = 25

/** A runtime on another machine (or another account), reached through `ssh … agentkeeperd connect --stdio`. */
export class SshRuntime {
  readonly client: RuntimeClient
  private connectedOnce = false
  /** While start() waits, its caller reports the outcome. */
  activeTarget?: string
  private nextTarget = 0
  private starting = true
  private ready: BridgeReady | null = null
  private lastError: string | null = null
  private failedDials = 0
  private refusals = 0

  constructor(private readonly options: SshRuntimeOptions) {
    const { connection } = options
    let expected = connection.instanceId
    const targets = [connection.target]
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
        const target = targets[this.nextTarget]!
        this.nextTarget = (this.nextTarget + 1) % targets.length
        if (target.startsWith('https://')) {
          if (!expected || !options.networkKey) throw new RuntimePermanentError('Pair this desktop first.', 'auth') // i18n-ignore: protocol
          const dialed = await dialNetwork(target, options.networkKey(expected))
          this.activeTarget = target
          this.ready = null
          return dialed
        }
        const dialed = await dialStdioBridge({
          command: options.sshCommand ?? 'ssh',
          args: sshArgs({ ...connection, target }),
          timeoutMs: connection.managedInstall ? 220_000 : 60_000,
          onStderr: (line) => console.warn(`[runtime-ssh] ${line}`),
        }).catch((error: unknown) => { throw this.classify(error) })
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

  retry(): void {
    this.nextTarget = 0
    this.failedDials = 0
    this.refusals = 0
    this.client.reconnectNow()
  }

  async stop(): Promise<void> {
    this.client.stop()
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
    if (state === 'connected') {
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
