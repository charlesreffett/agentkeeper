import net from 'node:net'
import { timingSafeEqual } from 'node:crypto'
import type { EventLog, LoggedEvent } from './event-log'
import { attachPeer, RPC_ERRORS, RpcError, type RpcPeer } from './peer'
import { PROTOCOL_VERSION, RUNTIME_METHODS, type ClientHello, type ServerHello, type SubscribeParams, type SubscribeResult } from './protocol'
import { listenPrivate } from './socket'
import { matchesTopic } from './topics'

export interface RuntimeConnection {
  readonly id: number
  readonly client: ClientHello['client'] | null
  request(method: string, params?: unknown, options?: { timeoutMs?: number }): Promise<unknown>
  notify(method: string, params?: unknown): void
}

export interface RuntimeServerOptions {
  token: string
  log: EventLog
  version: string
  /** Called synchronously so it agrees with the seq it is returned with. */
  snapshot: () => unknown
  /** Application methods: IPC channel names with their argument lists. */
  call: (method: string, params: unknown[], connection: RuntimeConnection) => unknown
  onShutdownRequest?: () => void
  onConnectionsChanged?: (connections: readonly RuntimeConnection[]) => void
}

interface Subscription {
  topics: string[]
  /** Live events held back until the subscribe response is on the wire. */
  held: LoggedEvent[] | null
}

class Connection implements RuntimeConnection {
  client: ClientHello['client'] | null = null
  subscription: Subscription | null = null

  constructor(readonly id: number, readonly peer: RpcPeer, readonly socket: net.Socket) {}

  request(method: string, params?: unknown, options?: { timeoutMs?: number }): Promise<unknown> {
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

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

export class RuntimeServer {
  private readonly server = net.createServer((socket) => this.accept(socket))
  private readonly live = new Set<Connection>()
  private nextId = 1

  constructor(private readonly options: RuntimeServerOptions) {}

  listen(socketPath: string): Promise<void> {
    return listenPrivate(this.server, socketPath)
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

  private accept(socket: net.Socket): void {
    const peer = attachPeer(socket, () => {
      this.live.delete(connection)
      this.options.onConnectionsChanged?.(this.connections())
    })
    const connection = new Connection(this.nextId++, peer, socket)
    this.live.add(connection)

    peer.handle(RUNTIME_METHODS.hello, (params) => {
      const hello = params as Partial<ClientHello> | undefined
      if (typeof hello?.token !== 'string' || !sameSecret(hello.token, this.options.token)) {
        setImmediate(() => socket.destroy())
        throw new RpcError(RPC_ERRORS.unauthenticated, 'Invalid runtime token')
      }
      if (hello.protocol !== PROTOCOL_VERSION) {
        setImmediate(() => socket.destroy())
        throw new RpcError(RPC_ERRORS.invalidRequest, `Unsupported protocol ${String(hello.protocol)}; runtime speaks ${PROTOCOL_VERSION}`)
      }
      const client = hello.client
      connection.client = {
        name: typeof client?.name === 'string' ? client.name : 'client',
        capabilities: Array.isArray(client?.capabilities) ? client.capabilities.filter((c): c is string => typeof c === 'string') : [],
      }
      this.options.onConnectionsChanged?.(this.connections())
      return { protocol: PROTOCOL_VERSION, pid: process.pid, version: this.options.version, seq: this.options.log.lastSeq } satisfies ServerHello
    })

    peer.handleAny((method, params) => {
      if (!connection.client) throw new RpcError(RPC_ERRORS.unauthenticated, 'Send runtime.hello first')
      if (method === RUNTIME_METHODS.subscribe) return this.subscribe(connection, params as SubscribeParams)
      if (method === RUNTIME_METHODS.shutdown) {
        setImmediate(() => this.options.onShutdownRequest?.())
        return undefined
      }
      if (method.startsWith('runtime.')) throw new RpcError(RPC_ERRORS.methodNotFound, `Method not found: ${method}`)
      if (params !== undefined && !Array.isArray(params)) throw new RpcError(RPC_ERRORS.invalidParams, 'Params must be an argument list')
      return this.options.call(method, (params ?? []) as unknown[], connection)
    })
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
