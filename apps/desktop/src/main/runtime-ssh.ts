import {
  dialStdioBridge,
  RuntimeClient,
  type BridgeReady,
  type LoggedEvent,
  type RuntimeConnectionState,
} from '@agentkeeper/runtime'
import { environmentsDir, environmentSshOptions } from './environments/ssh'
import { runtimePaths } from './runtime/environment'
import type { RuntimeConnectionSetting } from '../shared/ipc-contract'
import type { RuntimeSnapshot, RuntimeStatus } from '../shared/runtime-protocol'

export type SshConnection = Extract<RuntimeConnectionSetting, { kind: 'ssh' }>

export interface SshRuntimeOptions {
  connection: SshConnection
  capabilities: string[]
  topics: string[]
  onEvent: (event: LoggedEvent) => void
  onSnapshot: (snapshot: RuntimeSnapshot, seq: number, initial: boolean) => void
  onStatus: (status: RuntimeStatus) => void
  /** Test seam: the program to run instead of the system `ssh`. */
  sshCommand?: string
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
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
    // A disposable environment trusts its pinned key only, never the user's known_hosts.
    ...(environment ? environmentSshOptions(environmentsRoot ?? environmentsDir(runtimePaths().userData), environment.id, environment.identity) : []),
    '--',
    connection.target,
    connection.remoteCommand || 'agentkeeperd',
    'connect',
    '--stdio',
    ...(connection.profile ? ['--profile', connection.profile] : []),
  ]
}

/** A runtime on another machine (or another account), reached through `ssh … agentkeeperd connect --stdio`. */
export class SshRuntime {
  readonly client: RuntimeClient
  private connectedOnce = false
  private ready: BridgeReady | null = null
  private lastError: string | null = null

  constructor(private readonly options: SshRuntimeOptions) {
    this.client = new RuntimeClient({
      dial: async () => {
        const dialed = await dialStdioBridge({
          command: options.sshCommand ?? 'ssh',
          args: sshArgs(options.connection),
          timeoutMs: 60_000,
          onStderr: (line) => console.warn(`[runtime-ssh] ${line}`),
        })
        this.ready = dialed.ready
        return dialed
      },
      client: { name: 'desktop', capabilities: options.capabilities },
      topics: options.topics,
      onEvent: options.onEvent,
      onSnapshot: (snapshot, seq) => options.onSnapshot(snapshot as RuntimeSnapshot, seq, !this.connectedOnce),
      onStateChange: (state, detail) => this.onState(state, detail?.error),
      // A remote host that is down stays down for a while; don't hammer it.
      backoff: { initialMs: 500, maxMs: 30_000 },
      waitForConnectionMs: 30_000,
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
      clearTimeout(timer)
    }
  }

  async stop(): Promise<void> {
    this.client.stop()
  }

  private onState(state: RuntimeConnectionState, error?: Error): void {
    if (error) this.lastError = error.message
    if (state === 'connected') {
      this.lastError = null
      if (this.connectedOnce) this.options.onStatus({ state: 'connected' })
      this.connectedOnce = true
    } else if (state === 'failed') {
      this.options.onStatus({ state: 'failed', ...(error ? { error: error.message } : {}) })
    } else if (state === 'disconnected' && this.connectedOnce) {
      this.options.onStatus({ state: 'reconnecting', ...(error ? { error: error.message } : {}) })
    }
  }
}
