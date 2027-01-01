import type { DesktopLifetimeResult, LoggedEvent, RuntimeClient, RuntimeWork } from '@agentkeeper/runtime'
import type { ConnectionProblem, RuntimeInfo, RuntimeInfoState, SavedRuntimeConnection, SshConnectionInput } from '../shared/ipc-contract'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '../shared/runtime-identity'
import { PEER_REQUEST_METHOD, type HostStatus, type RuntimeSnapshot, type RuntimeStatus } from '../shared/runtime-protocol'
import { isRuntimeInstanceId } from './runtime/instance-id'
import { callSupported, outdatedRuntime } from './runtime-compatibility'
import { setRuntimeTransport } from './runtime-link'
import type { RuntimeDirectory } from './runtime-router'
import { normalizeSshConnection, runtimeIdFor } from './settings-normalize'

/** A started runtime: the local RuntimeSupervisor or an SshRuntime. */
export interface RuntimeHost {
  readonly client: Pick<RuntimeClient, 'state' | 'server' | 'supports' | 'call' | 'updateClient' | 'wake'>
  /** Set by hosts that retry in the background. */
  readonly activeTarget?: string
  readonly error?: string | null
  readonly problems?: ConnectionProblem[]
  /** Resolves once connected; a host that retries in the background may resolve earlier and reports the rest through onStatus. */
  start(): Promise<unknown>
  /** Replaces `client.wake()` for hosts with more to do after sleep. */
  wake?(): void
  /** Tries again now, also after a failure that stopped the retries. */
  retry(): void
  stop(): Promise<void>
  /** Local runtime only: what quitting this app does to it. */
  readonly background?: DesktopLifetimeResult | null
  updateLifetime?(): Promise<void>
  work?(): Promise<RuntimeWork | null>
}

export interface HostCallbacks {
  /** Something `background` reports changed. */
  onChanged(): void
  onEvent(event: LoggedEvent): void
  onSnapshot(snapshot: RuntimeSnapshot, seq: number, initial: boolean): void
  onStatus(status: HostStatus): void
}

export interface RuntimeConnectionsOptions {
  createHost(runtimeId: RuntimeId, connection: SavedRuntimeConnection | null, callbacks: HostCallbacks): RuntimeHost
  saved: { get(): SavedRuntimeConnection[]; set(connections: SavedRuntimeConnection[]): void }
  localLabel(): string
  appVersion: string
  text: { duplicate(label: string): string; invalidTarget(): string; unsupported(label: string, version: string): string }
  onEvent(event: LoggedEvent, runtimeId: RuntimeId): void
  /** A runtime is ready for calls, for the first time or again. */
  onConnected(runtimeId: RuntimeId): void
  onStatus(status: RuntimeStatus): void
  onChanged(runtimes: RuntimeInfo[]): void
  /** The connection was given up, not lost: it was edited, turned off, or removed. */
  onClosed(runtimeId: RuntimeId): void
  onRemoved(runtimeId: RuntimeId): void
}

/** Addresses do not count: a provider may give one environment's address to the next. */
function sameEnvironment({ environment: a }: SshConnectionInput, { environment: b }: SshConnectionInput): boolean {
  return !!a && !!b && a.id === b.id && a.managedBy === b.managedBy
}

interface Entry {
  id: RuntimeId
  connection: SavedRuntimeConnection | null
  host: RuntimeHost | null
  state: RuntimeInfoState
  error: string | undefined
  /** Why the host stopped retrying. */
  failure: RuntimeInfo['failure']
  /** Last hello, kept so a dropped server still shows its name. */
  hello: RuntimeInfo['runtime']
  /** Events were lost; views must be rebuilt once the connection is usable. */
  lostEvents: boolean
}

/**
 * The runtimes this desktop uses: the local one and every saved SSH
 * connection, each with its own process or stream, event sequence, and
 * state. Nothing done to one entry touches another.
 */
export class RuntimeConnections implements RuntimeDirectory {
  private readonly entries = new Map<RuntimeId, Entry>()
  /** Environments not dialed yet, because the runtime that manages them may know that they are suspended. */
  private readonly deferred = new Set<RuntimeId>()
  /** Managers that already answered, or cannot. */
  private readonly asked = new Set<RuntimeId>()

  constructor(private readonly options: RuntimeConnectionsOptions) {
    this.entries.set(LOCAL_RUNTIME_ID, this.newEntry(LOCAL_RUNTIME_ID, null))
    for (const connection of options.saved.get()) this.entries.set(connection.id, this.newEntry(connection.id, connection))
  }

  /** Rejects when the local runtime cannot start; the app needs it for plugins and its own servers. */
  async startLocal(): Promise<void> {
    await this.open(this.entries.get(LOCAL_RUNTIME_ID)!, true)
  }

  /** Starts every enabled SSH connection without waiting for any of them, except environments whose manager is about to answer. */
  startSaved(): void {
    for (const entry of this.entries.values()) {
      if (!entry.connection?.enabled || entry.host) continue
      const manager = entry.connection.environment && this.entries.get(entry.connection.environment.managedBy)
      if (manager && !this.asked.has(manager.id) && (manager.state === 'connected' || manager.connection?.enabled && manager.state === 'connecting')) this.deferred.add(entry.id)
      else void this.open(entry)
    }
  }

  /** Dials the environments of a runtime that has been asked about them, or that cannot be. */
  startEnvironments(managedBy: RuntimeId): void {
    this.asked.add(managedBy)
    for (const id of [...this.deferred]) {
      const entry = this.entries.get(id)
      if (entry?.connection?.environment?.managedBy !== managedBy) continue
      this.deferred.delete(id)
      if (entry.connection.enabled && !entry.host) void this.open(entry)
    }
  }

  list(): RuntimeInfo[] {
    return [...this.entries.values()].map((entry) => this.describe(entry))
  }

  stateOf(runtimeId: RuntimeId): RuntimeInfoState | null {
    return this.entries.get(runtimeId)?.state ?? null
  }

  labelOf(runtimeId: RuntimeId): string {
    const entry = this.entries.get(runtimeId)
    return entry ? this.label(entry) : runtimeId
  }

  connectedIds(): RuntimeId[] {
    return [...this.entries.values()].filter((entry) => entry.state === 'connected').map((entry) => entry.id)
  }

  add(input: SshConnectionInput, instanceId?: string): RuntimeInfo {
    const connection = this.validate(input)
    if (!instanceId && (connection.alternateTargets || connection.target.startsWith('https://'))) throw new Error(this.options.text.invalidTarget())
    this.assertNotSaved(connection)
    const id = runtimeIdFor(connection, new Set(this.entries.keys()))
    const entry = this.newEntry(id, { id, ...connection, ...(instanceId ? { instanceId } : {}), enabled: true })
    this.entries.set(id, entry)
    this.save()
    void this.open(entry)
    return this.describe(entry)
  }

  async update(runtimeId: RuntimeId, input: SshConnectionInput): Promise<RuntimeInfo> {
    const entry = this.savedEntry(runtimeId)
    const { environment } = entry.connection!
    // The address and host key of an environment come from the runtime that manages it.
    const connection = this.validate(environment ? { ...entry.connection!, name: input.name } : input)
    this.assertNotSaved(connection, runtimeId)
    return this.replace(entry, connection)
  }

  /** Adds an environment, or turns its saved connection on at the address it has now. */
  async connectEnvironment(input: SshConnectionInput): Promise<RuntimeInfo> {
    const connection = this.validate(input)
    const entry = [...this.entries.values()].find((other) => other.connection && sameEnvironment(other.connection, connection))
    if (!entry) return this.add(input)
    const { host } = entry
    await this.replace(entry, { ...connection, name: entry.connection!.name ?? connection.name })
    if (host && entry.host === host) await this.reconnect(entry.id)
    return this.setEnabled(entry.id, true)
  }

  private async replace(entry: Entry, connection: SshConnectionInput): Promise<RuntimeInfo> {
    const previous = entry.connection!
    if ((connection.alternateTargets || connection.target.startsWith('https://')) && !previous.instanceId) throw new Error(this.options.text.invalidTarget())
    const moved = previous.managedInstall !== connection.managedInstall || JSON.stringify(previous.alternateTargets) !== JSON.stringify(connection.alternateTargets)
      || previous.target !== connection.target || previous.profile !== connection.profile
      || previous.remoteCommand !== connection.remoteCommand || previous.environment?.identity !== connection.environment?.identity
    entry.connection = { id: entry.id, ...connection, ...(previous.instanceId ? { instanceId: previous.instanceId } : {}), enabled: previous.enabled, ...(previous.paused ? { paused: previous.paused } : {}) }
    this.save()
    if (moved) {
      await this.close(entry)
      entry.hello = undefined
      if (entry.connection.enabled) void this.open(entry)
    }
    this.changed()
    return this.describe(entry)
  }

  async setEnabled(runtimeId: RuntimeId, enabled: boolean): Promise<RuntimeInfo> {
    const entry = this.savedEntry(runtimeId)
    const { paused: _paused, ...connection } = entry.connection!
    entry.connection = { ...connection, enabled }
    this.save()
    if (!enabled) await this.close(entry)
    else if (!entry.host) void this.open(entry)
    this.changed()
    return this.describe(entry)
  }

  /** Turns an environment's connection off, remembering that the user did not. */
  async pause(runtimeId: RuntimeId, paused: NonNullable<SavedRuntimeConnection['paused']>): Promise<void> {
    const entry = this.savedEntry(runtimeId)
    if (entry.connection!.paused === paused) return
    entry.connection = { ...entry.connection!, enabled: false, paused }
    this.save()
    await this.close(entry)
    this.changed()
  }

  async remove(runtimeId: RuntimeId): Promise<void> {
    const entry = this.savedEntry(runtimeId)
    this.entries.delete(runtimeId)
    this.save()
    await this.close(entry)
    this.options.onRemoved(runtimeId)
    this.changed()
  }

  async reconnect(runtimeId: RuntimeId): Promise<void> {
    const entry = this.entries.get(runtimeId)
    if (!entry || entry.state === 'connected' || entry.state === 'disabled') return
    if (entry.host) {
      this.setState(entry, 'connecting')
      entry.host.retry()
    } else {
      await this.open(entry)
    }
  }

  /** Sleep freezes backoff timers and can leave a dead connection that looks open. */
  wake(): void {
    for (const { host } of this.entries.values()) host?.wake ? host.wake() : host?.client.wake()
  }

  /** Drops connections whose saved entry is gone, after settings were reset. */
  async syncSaved(): Promise<void> {
    const saved = new Set(this.options.saved.get().map((connection) => connection.id))
    for (const entry of [...this.entries.values()]) {
      if (!entry.connection || saved.has(entry.id)) continue
      this.entries.delete(entry.id)
      await this.close(entry)
      this.options.onRemoved(entry.id)
    }
    this.changed()
  }

  updateCapabilities(capabilitiesFor: (runtimeId: RuntimeId) => string[]): void {
    for (const { id, host } of this.entries.values()) void host?.client.updateClient({ name: 'desktop', capabilities: capabilitiesFor(id) }).catch(() => {})
  }

  /** A setting that the local runtime is told about changed. */
  async updateLifetime(): Promise<void> {
    await this.entries.get(LOCAL_RUNTIME_ID)!.host?.updateLifetime?.()
  }

  async localWork(): Promise<RuntimeWork | null> {
    return await this.entries.get(LOCAL_RUNTIME_ID)!.host?.work?.() ?? null
  }

  /** Label text depends on the UI language. */
  refresh(): void {
    this.changed()
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.entries.values()].map((entry) => this.close(entry)))
  }

  private newEntry(id: RuntimeId, connection: SavedRuntimeConnection | null): Entry {
    return { id, connection, host: null, state: connection?.enabled === false ? 'disabled' : 'connecting', error: undefined, failure: undefined, hello: undefined, lostEvents: false }
  }

  private validate(input: SshConnectionInput): SshConnectionInput {
    const connection = normalizeSshConnection(input)
    if (!connection) throw new Error(this.options.text.invalidTarget())
    return connection
  }

  private assertNotSaved(connection: SshConnectionInput, except?: RuntimeId): void {
    const targets = new Set([connection.target, ...connection.alternateTargets ?? []])
    const same = [...this.entries.values()].find(({ id, connection: other }) =>
      id !== except && other && (connection.environment || other.environment
        ? sameEnvironment(other, connection)
        : (other.profile ?? 'default') === (connection.profile ?? 'default')
          && [other.target, ...other.alternateTargets ?? []].some(target => targets.has(target))))
    if (same) throw new Error(this.options.text.duplicate(this.label(same)))
  }

  private savedEntry(runtimeId: RuntimeId): Entry {
    const entry = this.entries.get(runtimeId)
    if (!entry?.connection) throw new Error(`Not a saved connection: ${runtimeId}`) // i18n-ignore: programming error
    return entry
  }

  private save(): void {
    this.options.saved.set([...this.entries.values()].flatMap((entry) => (entry.connection ? [entry.connection] : [])))
  }

  private async open(entry: Entry, rethrow = false): Promise<void> {
    this.deferred.delete(entry.id)
    // Callbacks from a host that was replaced or stopped are ignored.
    const current = () => entry.host === host
    const host = this.options.createHost(entry.id, entry.connection, {
      onEvent: (event) => { if (current()) this.options.onEvent(event, entry.id) },
      onSnapshot: (_snapshot, _seq, initial) => {
        if (!initial && current()) entry.lostEvents = true
      },
      onStatus: (status) => { if (current()) this.hostStatus(entry, status) },
      onChanged: () => { if (current()) this.changed() },
    })
    entry.host = host
    setRuntimeTransport(entry.id, {
      call: (method, params) => callSupported(host.client, method, params, (version) => this.options.text.unsupported(this.label(entry), version)),
    })
    this.setState(entry, 'connecting')
    try {
      await host.start()
      if (!current()) return
      if (host.client.state === 'connected') this.connected(entry)
      // A failure already came through onStatus, with its reason.
      else if (entry.state === 'connecting') this.setState(entry, host.client.state === 'failed' ? 'failed' : 'reconnecting', host.error ?? undefined)
    } catch (error) {
      if (current()) this.setState(entry, 'failed', error instanceof Error ? error.message : String(error))
      if (rethrow) throw error
    }
  }

  private async close(entry: Entry): Promise<void> {
    this.deferred.delete(entry.id)
    const host = entry.host
    entry.host = null
    setRuntimeTransport(entry.id, null)
    entry.state = entry.connection?.enabled === false ? 'disabled' : 'connecting'
    entry.error = undefined
    entry.failure = undefined
    if (host) this.options.onClosed(entry.id)
    await host?.stop().catch((error: unknown) => console.error(`[runtime] stopping ${entry.id} failed:`, error))
  }

  private hostStatus(entry: Entry, status: HostStatus): void {
    if (status.state === 'connected') {
      this.connected(entry)
      return
    }
    if (status.state === 'resynced') return
    console.warn(`[runtime] ${entry.id} ${status.state}${status.error ? `: ${status.error}` : ''}`)
    this.setState(entry, status.state, status.error, status.failure)
    // A server that was not reachable since the app started has not dropped.
    if (status.state !== 'reconnecting' || entry.hello) this.options.onStatus({ runtimeId: entry.id, ...status })
  }

  private connected(entry: Entry): void {
    if (entry.state === 'connected') {
      // The host moved to another route without losing the connection.
      if (entry.lostEvents) this.options.onStatus({ runtimeId: entry.id, state: 'resynced' })
      entry.lostEvents = false
      this.changed()
      return
    }
    const server = entry.host?.client.server
    if (server?.instance) {
      const { owner, host, profile, dataDir, instanceId } = server.instance
      entry.hello = { ...(isRuntimeInstanceId(instanceId) ? { instanceId } : {}), owner, host, profile, dataDir, version: server.version, pid: server.pid, protocol: server.protocol }
    }
    const twin = this.twinOf(entry)
    if (twin) {
      // Two connections to one runtime would list every session twice.
      const message = this.options.text.duplicate(this.label(twin))
      void this.close(entry).then(() => this.setState(entry, 'failed', message))
      return
    }
    if (entry.connection && !entry.connection.instanceId && entry.hello?.instanceId) {
      entry.connection = { ...entry.connection, instanceId: entry.hello.instanceId }
      this.save()
    }
    this.setState(entry, 'connected')
    this.options.onConnected(entry.id)
    this.options.onStatus({ runtimeId: entry.id, state: entry.lostEvents ? 'resynced' : 'connected' })
    entry.lostEvents = false
  }

  private twinOf(entry: Entry): Entry | undefined {
    const mine = entry.hello
    if (!mine || !entry.connection) return undefined
    return [...this.entries.values()].find((other) => {
      if (other === entry) return false
      const id = other.connection?.instanceId ?? other.hello?.instanceId
      if (mine.instanceId && id) return id === mine.instanceId && (!!other.connection?.instanceId || other.state === 'connected')
      return other.state === 'connected' && other.hello?.host === mine.host && other.hello.owner === mine.owner
        && other.hello.dataDir === mine.dataDir && other.hello.pid === mine.pid
    })
  }

  private setState(entry: Entry, state: RuntimeInfoState, error?: string, failure?: RuntimeInfo['failure']): void {
    entry.state = state
    entry.error = error
    entry.failure = failure
    this.changed()
    if (state === 'failed' || state === 'reconnecting') this.startEnvironments(entry.id)
  }

  private changed(): void {
    this.options.onChanged(this.list())
  }

  private label({ connection, hello }: Entry): string {
    if (!connection) return this.options.localLabel()
    if (connection.name) return connection.name
    if (hello) return `${hello.owner}@${hello.host}${hello.profile !== 'default' ? ` (${hello.profile})` : ''}`
    return `${connection.target}${connection.profile ? ` (${connection.profile})` : ''}`
  }

  private describe(entry: Entry): RuntimeInfo {
    // An admin link's method list is short on purpose, not for lack of an update.
    const limited = entry.state === 'connected' && !!entry.host?.activeTarget?.startsWith('https://') && !entry.host.client.supports(PEER_REQUEST_METHOD)
    const outdated = !limited && entry.state === 'connected' && entry.host ? outdatedRuntime(entry.host.client, this.options.appVersion) : undefined
    return {
      id: entry.id,
      kind: !entry.connection ? 'local' : (entry.host?.activeTarget ?? entry.connection.target).startsWith('https://') ? 'https' : 'ssh',
      label: this.label(entry),
      state: entry.state,
      ...(entry.error ? { error: entry.error } : {}),
      ...(entry.failure ? { failure: entry.failure } : {}),
      ...(entry.host?.problems?.length ? { problems: entry.host.problems } : {}),
      ...(outdated ? { outdated } : {}),
      ...(limited ? { limited } : {}),
      ...(entry.state === 'connected' && entry.host?.activeTarget ? { activeTarget: entry.host.activeTarget } : {}),
      ...(entry.connection ? { connection: entry.connection } : {}),
      ...(entry.hello ? { runtime: entry.hello } : {}),
      ...(entry.host?.background ? { background: { ...entry.host.background } } : {}),
    }
  }
}
