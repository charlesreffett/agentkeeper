import net from 'node:net'
import type { LoggedEvent } from './event-log'
import { attachPeer, RPC_ERRORS, RpcError, type NotificationHandler, type RpcHandler, type RpcPeer } from './peer'
import { PROTOCOL_VERSION, RUNTIME_METHODS, type ClientHello, type ServerHello, type SubscribeResult } from './protocol'

export type RuntimeConnectionState = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'stopped'

export interface RuntimeEndpoint {
  socketPath: string
  token: string
}

export interface RuntimeClientOptions {
  /** Read on every attempt: a restarted runtime has a new socket and token. */
  endpoint: () => RuntimeEndpoint | null | Promise<RuntimeEndpoint | null>
  client: ClientHello['client']
  topics: string[]
  onEvent: (event: LoggedEvent) => void
  /** The client fell too far behind to replay and must reload its state. */
  onSnapshot: (snapshot: unknown, seq: number) => void
  onStateChange?: (state: RuntimeConnectionState, detail?: { error?: Error; hello?: ServerHello }) => void
  backoff?: { initialMs: number; maxMs: number }
  /** How long a call made while disconnected waits for the connection. */
  waitForConnectionMs?: number
}

export class RuntimeClient {
  private peer: RpcPeer | null = null
  private socket: net.Socket | null = null
  private status: RuntimeConnectionState = 'idle'
  private seq = 0
  private attempt = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private readonly handlers = new Map<string, RpcHandler>()
  private readonly notificationHandlers = new Map<string, NotificationHandler>()
  private readonly waiters = new Set<{ resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()

  constructor(private readonly options: RuntimeClientOptions) {}

  get state(): RuntimeConnectionState {
    return this.status
  }

  get lastSeq(): number {
    return this.seq
  }

  /** Requests the runtime makes of this client, e.g. `client.browserTool`. */
  handle(method: string, handler: RpcHandler): void {
    this.handlers.set(method, handler)
    this.peer?.handle(method, handler)
  }

  onNotification(method: string, handler: NotificationHandler): void {
    this.notificationHandlers.set(method, handler)
    this.peer?.onNotification(method, handler)
  }

  /** Resolves once connected and subscribed; keeps retrying until then. */
  start(): Promise<void> {
    if (this.status === 'stopped') return Promise.reject(new Error('Runtime client is stopped'))
    if (this.status === 'idle') void this.connect()
    return this.waitForConnection(Number.POSITIVE_INFINITY)
  }

  async call(method: string, params: unknown[] = [], options: { timeoutMs?: number } = {}): Promise<unknown> {
    if (this.status !== 'connected') await this.waitForConnection(this.options.waitForConnectionMs ?? 30_000)
    return this.peer!.request(method, params, options)
  }

  notify(method: string, params: unknown[] = []): void {
    this.peer?.notify(method, params)
  }

  /** Drops the current connection and dials again at once. */
  reconnectNow(): void {
    if (this.status === 'stopped') return
    this.attempt = 0
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    if (this.socket) this.socket.destroy()
    else void this.connect()
  }

  stop(): void {
    this.setState('stopped')
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.socket?.destroy()
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer)
      waiter.reject(new RpcError(RPC_ERRORS.connectionClosed, 'Runtime client stopped'))
    }
    this.waiters.clear()
  }

  private waitForConnection(timeoutMs: number): Promise<void> {
    if (this.status === 'connected') return Promise.resolve()
    if (this.status === 'stopped') return Promise.reject(new RpcError(RPC_ERRORS.connectionClosed, 'Runtime client stopped'))
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve: () => { clearTimeout(waiter.timer); this.waiters.delete(waiter); resolve() },
        reject: (error: Error) => { clearTimeout(waiter.timer); this.waiters.delete(waiter); reject(error) },
        timer: Number.isFinite(timeoutMs)
          ? setTimeout(() => waiter.reject(new RpcError(RPC_ERRORS.timeout, 'The AgentKeeper runtime is not reachable')), timeoutMs)
          : (undefined as unknown as ReturnType<typeof setTimeout>),
      }
      this.waiters.add(waiter)
    })
  }

  private setState(state: RuntimeConnectionState, detail?: { error?: Error; hello?: ServerHello }): void {
    if (this.status === 'stopped' && state !== 'stopped') return
    this.status = state
    this.options.onStateChange?.(state, detail)
    if (state === 'connected') for (const waiter of [...this.waiters]) waiter.resolve()
  }

  private scheduleRetry(error?: Error): void {
    if (this.status === 'stopped') return
    this.setState('disconnected', error ? { error } : undefined)
    const { initialMs, maxMs } = this.options.backoff ?? { initialMs: 100, maxMs: 5_000 }
    const delay = Math.min(maxMs, initialMs * 2 ** this.attempt++) * (0.75 + Math.random() * 0.5)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.connect()
    }, delay)
  }

  private async connect(): Promise<void> {
    if (this.status === 'stopped' || this.status === 'connecting') return
    this.setState('connecting')
    let endpoint: RuntimeEndpoint | null
    try {
      endpoint = await this.options.endpoint()
    } catch (error) {
      this.scheduleRetry(error as Error)
      return
    }
    if (!endpoint) {
      this.scheduleRetry(new Error('No runtime is running'))
      return
    }
    const socket = net.connect(endpoint.socketPath)
    this.socket = socket
    let opened = false
    const peer = attachPeer(socket, (error) => {
      if (this.socket === socket) { this.socket = null; this.peer = null }
      if (this.status !== 'stopped') this.scheduleRetry(error ?? (opened ? new Error('Runtime connection closed') : undefined))
    })
    for (const [method, handler] of this.handlers) peer.handle(method, handler)
    for (const [method, handler] of this.notificationHandlers) peer.onNotification(method, handler)
    // Live events can share a read with the subscribe response and be parsed
    // before the replay it carries is applied; hold them until it is.
    const early: LoggedEvent[] = []
    peer.onNotification(RUNTIME_METHODS.event, (params) => {
      const event = params as LoggedEvent
      if (typeof event?.seq !== 'number') return
      if (this.peer !== peer) early.push(event)
      else this.apply(event)
    })
    socket.once('connect', () => {
      opened = true
      void this.handshake(peer, endpoint!.token, early).catch((error: Error) => {
        console.warn('[runtime-client] handshake failed:', error.message)
        socket.destroy()
      })
    })
  }

  private apply(event: LoggedEvent): void {
    if (event.seq <= this.seq) return
    this.seq = event.seq
    this.options.onEvent(event)
  }

  private async handshake(peer: RpcPeer, token: string, early: LoggedEvent[]): Promise<void> {
    const hello = await peer.request(RUNTIME_METHODS.hello, {
      token, protocol: PROTOCOL_VERSION, client: this.options.client,
    } satisfies ClientHello, { timeoutMs: 10_000 }) as ServerHello
    const subscribed = await peer.request(RUNTIME_METHODS.subscribe, { topics: this.options.topics, since: this.seq }, { timeoutMs: 30_000 }) as SubscribeResult
    if (subscribed.status === 'snapshot-required') {
      this.seq = subscribed.seq
      this.options.onSnapshot(subscribed.snapshot, subscribed.seq)
    } else {
      for (const event of subscribed.events) this.apply(event)
      this.seq = Math.max(this.seq, subscribed.seq)
    }
    this.peer = peer
    for (const event of early.splice(0)) this.apply(event)
    this.attempt = 0
    this.setState('connected', { hello })
  }
}
