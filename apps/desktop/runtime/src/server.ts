import net from 'node:net'
import type { Duplex } from 'node:stream'
import { clientProof, newNonce, sameSecret, serverProof } from './auth'
import type { DesktopLease, DesktopLifetimeParams, DesktopLifetimeResult, KeepAwakeState } from './desktop-lease'
import type { EventLog, LoggedEvent } from './event-log'
import { FORWARD_METHODS, serveForwarding } from './forward'
import { attachPeer, RPC_ERRORS, RpcError, type RequestOptions, type RpcPeer } from './peer'
import {
  PROTOCOL_VERSION,
  protocolMismatchMessage,
  RUNTIME_METHODS,
  type ChallengeParams,
  type ChallengeResult,
  type ClientHello,
  type RuntimeInstanceInfo,
  type RuntimeStatusInfo,
  type RuntimeWork,
  type ServerHello,
  type SubscribeParams,
  type SubscribeResult,
} from './protocol'
import { listenPrivate } from './socket'
import { matchesTopic } from './topics'

export interface RuntimeConnection {
  readonly id: number
  readonly client: ClientHello['client'] | null
  request(method: string, params?: unknown, options?: RequestOptions): Promise<unknown>
  notify(method: string, params?: unknown): void
}

export interface RuntimeServerOptions {
  token: string
  log: EventLog
  version: string
  instance?: RuntimeInstanceInfo
  /** Application methods `call` serves, advertised in the handshake. */
  methods?: () => string[]
  /** See RuntimeStatusInfo.install. */
  install?: string
  /** Overrides the protocol this server speaks; tests use it to provoke a mismatch. */
  protocol?: number
  /** A connection that has not authenticated by then is dropped. */
  authTimeoutMs?: number
  /** Called synchronously so it agrees with the seq it is returned with. */
  snapshot: () => unknown
  /** Application methods: IPC channel names with their argument lists. */
  call: (method: string, params: unknown[], connection: RuntimeConnection, signal: AbortSignal) => unknown
  onShutdownRequest?: () => void
  /** Present when a desktop started this runtime. */
  desktop?: DesktopLease
  /** Applies the desktop's wish to keep this computer awake while work runs. */
  keepAwake?: (enabled: boolean) => KeepAwakeState
  work?: () => RuntimeWork
  /** Data went through a port a client opened, in either direction. */
  onForwardedTraffic?: () => void
  onConnectionsChanged?: (connections: readonly RuntimeConnection[]) => void
}

/** Checks and records what a connection that arrived over the network does. Throws to refuse. */
export type ConnectionGuard = <T>(method: string, run: () => T) => T

interface Subscription {
  topics: string[]
  /** Live events held back until the subscribe response is on the wire. */
  held: LoggedEvent[] | null
}

class Connection implements RuntimeConnection {
  client: ClientHello['client'] | null = null
  subscription: Subscription | null = null
  authenticated = false
  nonces: { client: string; server: string } | null = null

  constructor(readonly id: number, readonly peer: RpcPeer, readonly socket: Duplex) {}

  request(method: string, params?: unknown, options?: RequestOptions): Promise<unknown> {
    return this.peer.request(method, params, options)
  }

  notify(method: string, params?: unknown): void {
    this.peer.notify(method, params)
  }

  deliver(event: LoggedEvent): void {
    const subscription = this.subscription
    if (!subscription || !matchesTopic(subscription.topics, event.topic)) return
    if (subscription.held) subscription.held.push(event)
    else this.peer.notify(RUNTIME_METHODS.event, event)
  }
}

export class RuntimeServer {
  private readonly server = net.createServer((socket) => this.accept(socket))
  private readonly live = new Set<Connection>()
  private nextId = 1
  private readonly startedAt = Date.now()

  constructor(private readonly options: RuntimeServerOptions) {}

  private get protocol(): number {
    return this.options.protocol ?? PROTOCOL_VERSION
  }

  status(): RuntimeStatusInfo {
    const instance = this.options.instance ?? { owner: '', uid: null, host: '', profile: 'default', dataDir: '', socketPath: '' }
    return {
      ...instance,
      pid: process.pid,
      version: this.options.version,
      protocol: this.protocol,
      startedAt: this.startedAt,
      seq: this.options.log.lastSeq,
      ...(this.options.install ? { install: this.options.install } : {}),
      clients: [...this.live].filter((c) => c.client).map((c) => ({ id: c.id, name: c.client!.name })),
      ...(this.options.desktop ? { desktop: { keepRunning: this.options.desktop.keepRunning } } : {}),
      ...(this.options.work ? { work: this.options.work() } : {}),
    }
  }

  listen(socketPath: string): Promise<void> {
    return listenPrivate(this.server, socketPath)
  }

  /** A socket someone else created and secured, e.g. systemd socket activation (`{ fd: 3 }`). */
  listenHandle(handle: { fd: number }): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(handle, () => {
        this.server.off('error', reject)
        resolve()
      })
    })
  }

  connections(): readonly RuntimeConnection[] {
    return [...this.live].filter((connection) => connection.client)
  }

  publish(event: LoggedEvent): void {
    this.options.log.record(event)
    for (const connection of this.live) connection.deliver(event)
  }

  /** First connected client that offers a capability, such as `browser`. */
  clientWith(capability: string): RuntimeConnection | null {
    for (const connection of this.live) if (connection.client?.capabilities.includes(capability)) return connection
    return null
  }

  async close(): Promise<void> {
    for (const connection of this.live) connection.socket.destroy()
    await new Promise<void>((resolve) => this.server.close(() => resolve()))
  }

  /** Serves a stream whose other end already proved that it is the owner, like a socket connection. */
  serve(stream: Duplex, guard: ConnectionGuard): void {
    this.accept(stream, guard)
  }

  private accept(socket: Duplex, guard?: ConnectionGuard): void {
    const peer = attachPeer(socket, () => {
      forwarding.close()
      this.live.delete(connection)
      this.options.desktop?.connectionClosed(connection)
      this.options.onConnectionsChanged?.(this.connections())
    })
    const connection = new Connection(this.nextId++, peer, socket)
    this.live.add(connection)
    const forwarding = serveForwarding(peer, () => connection.client !== null, this.options.onForwardedTraffic, (port) => guard?.(`${FORWARD_METHODS.allow} ${port}`, () => {}))

    connection.authenticated = !!guard
    const reject = (code: number, message: string, data?: Record<string, unknown>): never => {
      setImmediate(() => socket.destroy())
      throw new RpcError(code, message, data)
    }
    const authTimer = setTimeout(() => { if (!connection.authenticated) socket.destroy() }, this.options.authTimeoutMs ?? 15_000)
    authTimer.unref?.()
    socket.once('close', () => clearTimeout(authTimer))
    const verify = (proof: unknown) => {
      const nonces = connection.nonces
      if (!nonces || typeof proof !== 'string' || !sameSecret(proof, clientProof(this.options.token, nonces.client, nonces.server))) {
        reject(RPC_ERRORS.unauthenticated, 'Invalid runtime credentials')
      }
      connection.authenticated = true
      clearTimeout(authTimer)
    }

    peer.handle(RUNTIME_METHODS.challenge, (params) => {
      const nonce = (params as Partial<ChallengeParams> | undefined)?.nonce
      if (connection.nonces || connection.authenticated) return reject(RPC_ERRORS.invalidRequest, 'Challenge already issued')
      if (typeof nonce !== 'string' || !/^[0-9a-f]{32,128}$/.test(nonce)) return reject(RPC_ERRORS.invalidParams, 'Challenge needs a hex nonce')
      const server = newNonce()
      connection.nonces = { client: nonce, server }
      return { nonce: server, proof: serverProof(this.options.token, nonce, server), protocol: this.protocol, version: this.options.version } satisfies ChallengeResult
    })

    peer.handle(RUNTIME_METHODS.authenticate, (params) => {
      if (!connection.authenticated) verify((params as { proof?: unknown } | undefined)?.proof)
      return this.serverHello()
    })

    peer.handle(RUNTIME_METHODS.hello, (params) => {
      const hello = params as Partial<ClientHello> | undefined
      if (!connection.authenticated) verify(hello?.proof)
      if (hello?.protocol !== this.protocol) {
        reject(RPC_ERRORS.protocolMismatch, protocolMismatchMessage(hello?.protocol, this.protocol, this.options.version), {
          runtimeProtocol: this.protocol, runtimeVersion: this.options.version,
        })
      }
      const client = hello!.client
      // A second hello on the same connection updates what the client offers.
      connection.client = {
        name: typeof client?.name === 'string' ? client.name : 'client',
        capabilities: Array.isArray(client?.capabilities) ? client.capabilities.filter((c): c is string => typeof c === 'string') : [],
      }
      this.options.onConnectionsChanged?.(this.connections())
      return this.serverHello()
    })

    peer.handleAny((method, params, _peer, signal) => {
      if (!connection.authenticated) return reject(RPC_ERRORS.unauthenticated, 'Authenticate first')
      if (method === RUNTIME_METHODS.status) return this.status()
      // Before the hello, so an app that speaks another protocol can still stop this runtime cleanly.
      if (method === RUNTIME_METHODS.shutdown) {
        guard?.(method, () => {})
        setImmediate(() => this.options.onShutdownRequest?.())
        return undefined
      }
      if (!connection.client) throw new RpcError(RPC_ERRORS.unauthenticated, 'Send runtime.hello first')
      if (method === RUNTIME_METHODS.subscribe) return this.subscribe(connection, params as SubscribeParams)
      // Only the app that started this runtime decides how long it lives.
      if (method === RUNTIME_METHODS.lifetime && !guard) return this.lifetime(connection, params as DesktopLifetimeParams)
      if (method.startsWith('runtime.')) throw new RpcError(RPC_ERRORS.methodNotFound, `Method not found: ${method}`)
      if (params !== undefined && !Array.isArray(params)) throw new RpcError(RPC_ERRORS.invalidParams, 'Params must be an argument list')
      const call = () => this.options.call(method, (params ?? []) as unknown[], connection, signal)
      return guard ? guard(method, call) : call()
    })
  }

  private lifetime(connection: Connection, params: DesktopLifetimeParams): DesktopLifetimeResult {
    if (typeof params?.keepRunning !== 'boolean' || !Number.isInteger(params.pid)) throw new RpcError(RPC_ERRORS.invalidParams, 'Lifetime needs keepRunning and pid')
    const { desktop } = this.options
    desktop?.renew(connection, params)
    const wanted = params.keepAwake === true
    const keepAwake = this.options.keepAwake?.(wanted) ?? (wanted ? 'unavailable' : 'off')
    return { managed: !!desktop, keepRunning: !desktop || desktop.keepRunning, keepAwake, startedAt: this.startedAt }
  }

  private serverHello(): ServerHello {
    return {
      protocol: this.protocol,
      pid: process.pid,
      version: this.options.version,
      seq: this.options.log.lastSeq,
      ...(this.options.instance ? { instance: this.options.instance } : {}),
      ...(this.options.methods ? { methods: this.options.methods() } : {}),
    }
  }

  private subscribe(connection: Connection, params: SubscribeParams): SubscribeResult {
    const topics = Array.isArray(params?.topics) ? params.topics.filter((t): t is string => typeof t === 'string') : ['*']
    const since = typeof params?.since === 'number' ? params.since : 0
    const subscription: Subscription = { topics, held: [] }
    connection.subscription = subscription
    // The response goes out after this handler's promise settles; anything
    // published before then waits so the client sees replay, then live.
    setImmediate(() => {
      const held = subscription.held ?? []
      subscription.held = null
      for (const event of held) connection.peer.notify(RUNTIME_METHODS.event, event)
    })
    const seq = this.options.log.lastSeq
    const replay = this.options.log.replay(since, topics)
    if (replay.kind === 'events') return { status: 'replay', seq, events: replay.events }
    return { status: 'snapshot-required', seq, reason: replay.reason, snapshot: this.options.snapshot() }
  }
}
