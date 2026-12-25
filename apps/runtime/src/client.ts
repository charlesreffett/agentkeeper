import net from 'node:net'
import type { Duplex } from 'node:stream'
import { clientProof, newNonce, sameSecret, serverProof } from './auth'
import type { LoggedEvent } from './event-log'
import { attachPeer, RPC_ERRORS, RpcError, type NotificationHandler, type RequestOptions, type RpcHandler, type RpcPeer } from './peer'
import {
  PROTOCOL_VERSION,
  protocolMismatchMessage,
  RUNTIME_METHODS,
  type ChallengeResult,
  type ClientHello,
  type ServerHello,
  type SubscribeResult,
} from './protocol'

/** `failed`: the runtime is reachable but unusable (wrong protocol); no retries until reconnectNow(). */
export type RuntimeConnectionState = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'failed' | 'stopped'

export interface RuntimeEndpoint {
  socketPath: string
  token: string
}

/** A stream that already reaches an authenticated runtime connection, such as `ssh host agentkeeperd connect --stdio`. */
export interface DialedRuntime {
  stream: Duplex
  close(): void
}

export class RuntimeIdentityError extends Error {
  override name = 'RuntimeIdentityError'
}

export class RuntimeProtocolError extends Error {
  override name = 'RuntimeProtocolError'
  constructor(message: string, readonly runtimeProtocol: number) {
    super(message)
  }
}

/**
 * Runs the challenge on a fresh connection and checks that the other end
 * knows the token before anything else is sent. Returns the client's proof
 * for `runtime.hello` or `runtime.authenticate`.
 */
export async function proveRuntime(peer: RpcPeer, token: string, timeoutMs = 10_000): Promise<{ proof: string; challenge: ChallengeResult }> {
  const nonce = newNonce()
  const challenge = await peer.request(RUNTIME_METHODS.challenge, { nonce }, { timeoutMs }) as ChallengeResult
  if (typeof challenge?.nonce !== 'string' || typeof challenge.proof !== 'string' || !sameSecret(challenge.proof, serverProof(token, nonce, challenge.nonce))) {
    throw new RuntimeIdentityError('The process on the runtime socket could not prove it is this account\'s AgentKeeper runtime')
  }
  if (challenge.protocol !== PROTOCOL_VERSION) {
    throw new RuntimeProtocolError(protocolMismatchMessage(PROTOCOL_VERSION, challenge.protocol, challenge.version), challenge.protocol)
  }
  return { proof: clientProof(token, nonce, challenge.nonce), challenge }
}

export interface RuntimeClientOptions {
  /** Read on every attempt: a restarted runtime has a new socket and token. */
  endpoint?: () => RuntimeEndpoint | null | Promise<RuntimeEndpoint | null>
  /** Alternative to `endpoint` for transports that authenticate on their own. */
  dial?: () => Promise<DialedRuntime>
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
  private socket: Duplex | null = null
  private hello: ServerHello | null = null
  private status: RuntimeConnectionState = 'idle'
  private seq = 0
  private attempt = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private readonly handlers = new Map<string, RpcHandler>()
  private readonly notificationHandlers = new Map<string, NotificationHandler>()
  private readonly disconnectListeners = new Set<() => void>()
  private connections = 0
  private failure: Error | null = null
  private readonly waiters = new Set<{ resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()

  constructor(private readonly options: RuntimeClientOptions) {}

  get state(): RuntimeConnectionState {
    return this.status
  }

  get lastSeq(): number {
    return this.seq
  }

  /** What the runtime said about itself on the current connection. */
  get server(): ServerHello | null {
    return this.hello
  }

  /** Re-announces this client, e.g. after its capabilities changed. */
  async updateClient(client: ClientHello['client']): Promise<void> {
    this.options.client = client
    if (this.status === 'connected' && this.peer) {
      await this.peer.request(RUNTIME_METHODS.hello, { protocol: PROTOCOL_VERSION, client } satisfies ClientHello, { timeoutMs: 10_000 })
    }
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

  async call(method: string, params: unknown[] = [], options: RequestOptions = {}): Promise<unknown> {
    if (this.status !== 'connected') await this.waitForConnection(this.options.waitForConnectionMs ?? 30_000)
    return this.peer!.request(method, params, options)
  }

  notify(method: string, params: unknown[] = []): void {
    this.peer?.notify(method, params)
  }

  /** Counts connections, so state tied to one can be told apart from the next. */
  get generation(): number {
    return this.connections
  }

  /** One request on the current connection, with params as given; never waits for a reconnect. */
  request(method: string, params: unknown, options: RequestOptions = {}): Promise<unknown> {
    if (!this.peer) return Promise.reject(new RpcError(RPC_ERRORS.connectionClosed, 'The runtime is not connected'))
    return this.peer.request(method, params, options)
  }

  notifyRaw(method: string, params: unknown): void {
    this.peer?.notify(method, params)
  }

  onDisconnected(listener: () => void): () => void {
    this.disconnectListeners.add(listener)
    return () => { this.disconnectListeners.delete(listener) }
  }

  /** Drops the current connection and dials again at once. */
  reconnectNow(): void {
    if (this.status === 'stopped') return
    this.attempt = 0
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    if (this.status === 'failed') this.status = 'disconnected'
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
    if (this.status === 'failed' && this.failure) return Promise.reject(this.failure)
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
    this.failure = state === 'failed' ? detail?.error ?? new Error('Runtime connection failed') : null
    this.options.onStateChange?.(state, detail)
    if (state === 'connected') for (const waiter of [...this.waiters]) waiter.resolve()
    if (state === 'failed') for (const waiter of [...this.waiters]) waiter.reject(this.failure!)
  }

  private scheduleRetry(error?: Error): void {
    if (this.status === 'stopped' || this.status === 'failed') return
    this.setState('disconnected', error ? { error } : undefined)
    const { initialMs, maxMs } = this.options.backoff ?? { initialMs: 100, maxMs: 5_000 }
    const delay = Math.min(maxMs, initialMs * 2 ** this.attempt++) * (0.75 + Math.random() * 0.5)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.connect()
    }, delay)
  }

  private async open(): Promise<{ stream: Duplex; token: string | null } | null> {
    if (this.options.dial) {
      const dialed = await this.options.dial()
      return { stream: dialed.stream, token: null }
    }
    const endpoint = await this.options.endpoint?.()
    if (!endpoint) return null
    const socket = net.connect(endpoint.socketPath)
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => { socket.off('error', reject); resolve() })
      socket.once('error', reject)
    })
    return { stream: socket, token: endpoint.token }
  }

  private async connect(): Promise<void> {
    if (this.status === 'stopped' || this.status === 'connecting' || this.status === 'failed') return
    this.setState('connecting')
    let opened: { stream: Duplex; token: string | null } | null
    try {
      opened = await this.open()
    } catch (error) {
      if (error instanceof RuntimeProtocolError) this.setState('failed', { error })
      else this.scheduleRetry(error as Error)
      return
    }
    if (!opened) {
      this.scheduleRetry(new Error('No runtime is running'))
      return
    }
    if ((this.status as RuntimeConnectionState) === 'stopped') { opened.stream.destroy(); return }
    const { stream, token } = opened
    this.socket = stream
    let failure: Error | undefined
    const peer = attachPeer(stream, (error) => {
      if (this.socket === stream) {
        const wasConnected = this.peer !== null
        this.socket = null; this.peer = null; this.hello = null
        if (wasConnected) for (const listener of this.disconnectListeners) listener()
      }
      if (this.status === 'stopped' || this.status === 'failed') return
      if (failure instanceof RuntimeProtocolError) this.setState('failed', { error: failure })
      else this.scheduleRetry(failure ?? error ?? new Error('Runtime connection closed'))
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
    void this.handshake(peer, token, early).catch((error: Error) => {
      failure = error instanceof RpcError && error.code === RPC_ERRORS.protocolMismatch
        ? new RuntimeProtocolError(error.message, Number(error.data?.['runtimeProtocol'] ?? 0))
        : error
      console.warn('[runtime-client] handshake failed:', error.message)
      stream.destroy()
    })
  }

  private apply(event: LoggedEvent): void {
    if (event.seq <= this.seq) return
    this.seq = event.seq
    this.options.onEvent(event)
  }

  private async handshake(peer: RpcPeer, token: string | null, early: LoggedEvent[]): Promise<void> {
    const proof = token === null ? undefined : (await proveRuntime(peer, token)).proof
    const hello = await peer.request(RUNTIME_METHODS.hello, {
      ...(proof ? { proof } : {}), protocol: PROTOCOL_VERSION, client: this.options.client,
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
    this.connections++
    this.hello = hello
    for (const event of early.splice(0)) this.apply(event)
    this.attempt = 0
    this.setState('connected', { hello })
  }
}
