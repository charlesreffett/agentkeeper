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

/** `failed`: retrying cannot help until someone acts (see RuntimePermanentError); no retries until reconnectNow(). */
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

export type RuntimeFailureKind = 'identity-changed' | 'auth' | 'host-key' | 'not-installed' | 'environment-stopped' | 'runtime-older' | 'runtime-newer'

/** Trying again without a change on either side gives the same result, so the client stops and waits for reconnectNow(). */
export class RuntimePermanentError extends Error {
  override name = 'RuntimePermanentError'
  constructor(message: string, readonly kind: RuntimeFailureKind) {
    super(message)
  }
}

export class RuntimeProtocolError extends RuntimePermanentError {
  override name = 'RuntimeProtocolError'
  constructor(message: string, readonly runtimeProtocol: number) {
    super(message, runtimeProtocol > PROTOCOL_VERSION ? 'runtime-newer' : 'runtime-older')
  }
}

/** Like proveRuntime, for the few control methods a runtime of any protocol version answers. */
export async function identifyRuntime(peer: RpcPeer, token: string, timeoutMs = 10_000): Promise<{ proof: string; challenge: ChallengeResult }> {
  const nonce = newNonce()
  const challenge = await peer.request(RUNTIME_METHODS.challenge, { nonce }, { timeoutMs }) as ChallengeResult
  if (typeof challenge?.nonce !== 'string' || typeof challenge.proof !== 'string' || !sameSecret(challenge.proof, serverProof(token, nonce, challenge.nonce))) {
    throw new RuntimeIdentityError('The process on the runtime socket could not prove it is this account\'s AgentKeeper runtime')
  }
  return { proof: clientProof(token, nonce, challenge.nonce), challenge }
}

/**
 * Runs the challenge on a fresh connection and checks that the other end
 * knows the token before anything else is sent. Returns the client's proof
 * for `runtime.hello` or `runtime.authenticate`.
 */
export async function proveRuntime(peer: RpcPeer, token: string, timeoutMs = 10_000): Promise<{ proof: string; challenge: ChallengeResult }> {
  const proven = await identifyRuntime(peer, token, timeoutMs)
  const { protocol, version } = proven.challenge
  if (protocol !== PROTOCOL_VERSION) throw new RuntimeProtocolError(protocolMismatchMessage(PROTOCOL_VERSION, protocol, version), protocol)
  return proven
}

export interface RuntimeClientOptions {
  /** Read on every attempt: a restarted runtime has a new socket and token. */
  endpoint?: () => RuntimeEndpoint | null | Promise<RuntimeEndpoint | null>
  /** Alternative to `endpoint` for transports that authenticate on their own. */
  dial?: () => Promise<DialedRuntime>
  client: ClientHello['client']
  topics: string[]
  /** Last seq an earlier run of this client applied; the events after it are replayed. */
  since?: number
  onEvent: (event: LoggedEvent) => void
  /** The client fell too far behind to replay and must reload its state. */
  onSnapshot: (snapshot: unknown, seq: number) => void
  /** Reject a different runtime before subscribing or replaying events. */
  validateHello?: (hello: ServerHello) => void
  onStateChange?: (state: RuntimeConnectionState, detail?: { error?: Error; hello?: ServerHello }) => void
  backoff?: { initialMs: number; maxMs: number }
  /** An attempt that has neither connected nor failed by then is abandoned and retried. */
  attemptTimeoutMs?: number
  /**
   * Probes an idle connection, for transports that can die without closing
   * (a laptop that slept, a network that dropped).
   */
  heartbeat?: { intervalMs: number; timeoutMs: number }
  /** How long a call made while disconnected waits for the connection. */
  waitForConnectionMs?: number
}

/** One dial and the connection it produced. Everything a superseded attempt still does is ignored. */
interface Attempt {
  stream: Duplex | null
  ended: boolean
  timer: ReturnType<typeof setTimeout> | null
}

export class RuntimeClient {
  private peer: RpcPeer | null = null
  private attempt: Attempt | null = null
  private hello: ServerHello | null = null
  private status: RuntimeConnectionState = 'idle'
  private seq = 0
  private failures = 0
  private reads = 0
  private probing = false
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private readonly handlers = new Map<string, RpcHandler>()
  private readonly notificationHandlers = new Map<string, NotificationHandler>()
  private readonly disconnectListeners = new Set<() => void>()
  private readonly holds = new Set<() => boolean>()
  private connections = 0
  private failure: Error | null = null
  private readonly waiters = new Set<{ resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()

  constructor(private readonly options: RuntimeClientOptions) {
    this.seq = options.since ?? 0
  }

  get state(): RuntimeConnectionState {
    return this.status
  }

  get lastSeq(): number {
    return this.seq
  }

  /** Why the client is in the `failed` state. */
  get failureReason(): Error | null {
    return this.failure
  }

  /** What the runtime said about itself on the current connection. */
  get server(): ServerHello | null {
    return this.hello
  }

  /** False only when the runtime listed its methods and this one is not among them. */
  supports(method: string): boolean {
    return !this.hello?.methods || this.hello.methods.includes(method)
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
    if (this.status === 'idle') this.connect()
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

  /** Keeps `switchTo` from replacing the connection while `busy` says so. */
  holdWhile(busy: () => boolean): () => void {
    this.holds.add(busy)
    return () => { this.holds.delete(busy) }
  }

  /** No request is waiting and nothing holds the connection, so replacing it interrupts nobody. */
  get idle(): boolean {
    return this.status === 'connected' && !!this.peer?.idle && ![...this.holds].some((busy) => busy())
  }

  /**
   * Moves to another connection to the same running process. The current one
   * serves until the new one is checked and has caught up, and stays when
   * anything fails (rejects) or the client is busy (resolves false).
   */
  async switchTo(dialed: DialedRuntime): Promise<boolean> {
    const live = this.attempt
    const { stream } = dialed
    const next: Attempt = { stream, ended: false, timer: null }
    let lost: Error | undefined
    const discard = () => {
      next.ended = true
      peer.close()
      stream.destroy()
    }
    const peer = attachPeer(stream, (error) => {
      if (this.attempt === next) return this.end(next, error ?? new Error('Runtime connection closed'))
      lost = error ?? new Error('Runtime connection closed')
      next.ended = true
    }, () => { this.reads++ })
    try {
      if (!live || this.status !== 'connected') return false
      const early = this.prepare(next, peer)
      const hello = await this.greet(peer, null)
      this.options.validateHello?.(hello)
      if (hello.pid !== this.hello?.pid) throw new Error('The new route reached another runtime process')
      const subscribed = await this.subscribe(peer)
      const replayed = subscribed.status !== 'snapshot-required'
      // Without a replay, the live connection still delivers what came before the subscription.
      for (let waited = 0; !replayed && this.seq < subscribed.seq && waited < 1_000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20))
      if (lost) throw lost
      if (this.attempt !== live || !this.idle) return false
      if (replayed) for (const event of subscribed.events) this.apply(event)
      else if (this.seq < subscribed.seq) this.options.onSnapshot(subscribed.snapshot, subscribed.seq)
      this.seq = Math.max(this.seq, subscribed.seq)
      this.abandon()
      this.adopt(next, peer, hello, early)
      return true
    } finally {
      if (this.attempt !== next) discard()
    }
  }

  /** Drops the current connection or attempt and dials again at once. */
  reconnectNow(): void {
    if (this.status === 'stopped') return
    this.failures = 0
    this.abandon()
    this.connect()
  }

  /**
   * Call after the machine slept or changed networks: skips the rest of a
   * backoff, and checks a connection that looks open. A failure that needs
   * the user stays put.
   */
  wake(probeTimeoutMs = 5_000): void {
    if (this.status === 'connected') void this.probe(probeTimeoutMs)
    else if (this.status === 'connecting' || this.status === 'disconnected') this.reconnectNow()
  }

  stop(): void {
    this.abandon()
    this.setState('stopped')
    for (const waiter of [...this.waiters]) waiter.reject(new RpcError(RPC_ERRORS.connectionClosed, 'Runtime client stopped'))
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
    if (this.status === 'stopped') return
    this.status = state
    this.failure = state === 'failed' ? detail?.error ?? new Error('Runtime connection failed') : null
    try {
      this.options.onStateChange?.(state, detail)
    } catch (error) {
      // A listener that throws (a window closing under it) must not end the retry loop.
      console.error('[runtime-client] state listener failed:', error)
    }
    if (state === 'connected') for (const waiter of [...this.waiters]) waiter.resolve()
    if (state === 'failed') for (const waiter of [...this.waiters]) waiter.reject(this.failure!)
  }

  /** Lets go of the current attempt, its stream, and any scheduled retry. */
  private abandon(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = null
    const attempt = this.attempt
    const peer = this.peer
    this.attempt = null
    this.peer = null
    this.hello = null
    if (!attempt) return
    attempt.ended = true
    if (attempt.timer) clearTimeout(attempt.timer)
    peer?.close()
    attempt.stream?.destroy()
    if (!peer) return
    for (const listener of [...this.disconnectListeners]) {
      try {
        listener()
      } catch (error) {
        // As for state listeners: the caller still has to schedule the retry.
        console.error('[runtime-client] disconnect listener failed:', error)
      }
    }
  }

  /** The single exit of every attempt: each one ends here once, and always leaves a retry, `failed`, or `stopped` behind. */
  private end(attempt: Attempt, error: Error): void {
    if (attempt.ended) return
    this.abandon()
    if (this.status === 'stopped') return
    if (error instanceof RuntimePermanentError) {
      this.setState('failed', { error })
      return
    }
    const { initialMs, maxMs } = this.options.backoff ?? { initialMs: 100, maxMs: 5_000 }
    const delay = Math.min(maxMs, initialMs * 2 ** this.failures++ * (0.75 + Math.random() * 0.5))
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.connect()
    }, delay)
    this.setState('disconnected', { error })
  }

  /** Drops the connection when the runtime stays silent; any traffic counts as an answer. */
  private async probe(timeoutMs: number): Promise<void> {
    const { peer, attempt } = this
    if (!peer || !attempt || this.probing) return
    this.probing = true
    const readsBefore = this.reads
    try {
      await peer.request(RUNTIME_METHODS.status, undefined, { timeoutMs })
    } catch (error) {
      if (this.reads === readsBefore) this.end(attempt, error as Error)
    } finally {
      this.probing = false
    }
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

  private connect(): void {
    if (this.status === 'stopped' || this.attempt) return
    const attempt: Attempt = { stream: null, ended: false, timer: null }
    this.attempt = attempt
    attempt.timer = setTimeout(() => this.end(attempt, new RpcError(RPC_ERRORS.timeout, 'The runtime did not answer in time')), this.options.attemptTimeoutMs ?? 90_000)
    this.setState('connecting')
    this.run(attempt).catch((error: unknown) => this.end(attempt, error instanceof Error ? error : new Error(String(error))))
  }

  private async run(attempt: Attempt): Promise<void> {
    const opened = await this.open()
    if (!opened) throw new Error('No runtime is running')
    const { stream, token } = opened
    if (attempt.ended) {
      stream.on('error', () => {})
      stream.destroy()
      return
    }
    attempt.stream = stream
    const peer = attachPeer(stream, (error) => this.end(attempt, error ?? new Error('Runtime connection closed')), () => { this.reads++ })
    const early = this.prepare(attempt, peer)
    try {
      await this.handshake(attempt, peer, token, early)
    } catch (error) {
      if (!attempt.ended) console.warn('[runtime-client] handshake failed:', (error as Error).message)
      throw error instanceof RpcError && error.code === RPC_ERRORS.protocolMismatch
        ? new RuntimeProtocolError(error.message, Number(error.data?.['runtimeProtocol'] ?? 0))
        : error
    }
  }

  private prepare(attempt: Attempt, peer: RpcPeer): LoggedEvent[] {
    for (const [method, handler] of this.handlers) peer.handle(method, handler)
    for (const [method, handler] of this.notificationHandlers) peer.onNotification(method, handler)
    // Live events can share a read with the subscribe response and be parsed
    // before the replay it carries is applied; hold them until it is.
    const early: LoggedEvent[] = []
    peer.onNotification(RUNTIME_METHODS.event, (params) => {
      const event = params as LoggedEvent
      if (attempt.ended || typeof event?.seq !== 'number') return
      if (this.peer !== peer) early.push(event)
      else this.apply(event)
    })
    return early
  }

  private async greet(peer: RpcPeer, token: string | null): Promise<ServerHello> {
    const proof = token === null ? undefined : (await proveRuntime(peer, token)).proof
    return await peer.request(RUNTIME_METHODS.hello, {
      ...(proof ? { proof } : {}), protocol: PROTOCOL_VERSION, client: this.options.client,
    } satisfies ClientHello, { timeoutMs: 10_000 }) as ServerHello
  }

  private async subscribe(peer: RpcPeer): Promise<SubscribeResult> {
    return await peer.request(RUNTIME_METHODS.subscribe, { topics: this.options.topics, since: this.seq }, { timeoutMs: 30_000 }) as SubscribeResult
  }

  private apply(event: LoggedEvent): void {
    if (event.seq <= this.seq) return
    this.seq = event.seq
    this.options.onEvent(event)
  }

  private async handshake(attempt: Attempt, peer: RpcPeer, token: string | null, early: LoggedEvent[]): Promise<void> {
    const hello = await this.greet(peer, token)
    if (attempt.ended) return
    this.options.validateHello?.(hello)
    const subscribed = await this.subscribe(peer)
    if (attempt.ended) return
    if (subscribed.status === 'snapshot-required') {
      this.seq = subscribed.seq
      this.options.onSnapshot(subscribed.snapshot, subscribed.seq)
    } else {
      for (const event of subscribed.events) this.apply(event)
      this.seq = Math.max(this.seq, subscribed.seq)
    }
    this.adopt(attempt, peer, hello, early)
    this.setState('connected', { hello })
  }

  private adopt(attempt: Attempt, peer: RpcPeer, hello: ServerHello, early: LoggedEvent[]): void {
    this.attempt = attempt
    this.peer = peer
    this.connections++
    this.hello = hello
    for (const event of early.splice(0)) this.apply(event)
    if (attempt.timer) clearTimeout(attempt.timer)
    attempt.timer = null
    this.failures = 0
    const { heartbeat } = this.options
    if (heartbeat) {
      this.heartbeatTimer = setInterval(() => { void this.probe(heartbeat.timeoutMs) }, heartbeat.intervalMs)
      this.heartbeatTimer.unref?.()
    }
  }
}
