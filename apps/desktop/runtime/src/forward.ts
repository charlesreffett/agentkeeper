import net from 'node:net'
import type { Duplex } from 'node:stream'
import { RPC_ERRORS, RpcError, type NotificationHandler, type RequestOptions, type RpcPeer } from './peer'
import { STREAM_METHODS, StreamMux } from './stream-mux'

export const FORWARD_METHODS = {
  /** A client opens a port; nothing else makes the runtime dial it. */
  allow: 'forward.allow',
  revoke: 'forward.revoke',
  connect: 'forward.connect',
} as const

const MAX_STREAMS = 512
const MAX_PORTS = 256
const DIAL_TIMEOUT_MS = 10_000

export function isForwardablePort(port: unknown): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65_535
}

/**
 * Addresses to dial for a loopback name, or null for anything that is not
 * loopback. Never resolves a name: `localhost` could be mapped elsewhere.
 */
export function loopbackAddresses(host: string): string[] | null {
  const name = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  // Dev servers differ on which family "localhost" binds.
  if (name === 'localhost' || name.endsWith('.localhost')) return ['127.0.0.1', '::1']
  if (net.isIPv4(name)) return name.startsWith('127.') ? [name] : null
  return name === '::1' ? ['::1'] : null
}

async function dial(addresses: string[], port: number, signal: AbortSignal): Promise<net.Socket> {
  let failure: Error = new Error('No address to connect to')
  for (const host of addresses) {
    try {
      return await new Promise<net.Socket>((resolve, reject) => {
        const socket = net.connect({ host, port, allowHalfOpen: true })
        const settle = (error?: Error) => {
          clearTimeout(timer)
          signal.removeEventListener('abort', onAbort)
          socket.off('error', settle)
          socket.off('connect', onConnect)
          if (error) {
            socket.on('error', () => {})
            socket.destroy()
            reject(error)
          } else resolve(socket)
        }
        const onConnect = () => settle()
        const onAbort = () => settle(new Error('Cancelled'))
        const timer = setTimeout(() => settle(new Error(`Connecting to port ${port} timed out`)), DIAL_TIMEOUT_MS)
        socket.once('connect', onConnect)
        socket.once('error', settle)
        signal.addEventListener('abort', onAbort, { once: true })
        if (signal.aborted) onAbort()
      })
    } catch (error) {
      failure = error as Error
      if (signal.aborted) break
    }
  }
  throw failure
}

/**
 * Joins two half-open streams. When one breaks the other breaks too; when one
 * finishes normally, the other is left to deliver what it still holds.
 */
export function splice(a: Duplex, b: Duplex): void {
  const follow = (from: Duplex, to: Duplex) => {
    from.on('error', () => {})
    from.on('close', () => {
      if (to.destroyed || (from.readableEnded && from.writableFinished)) return
      // A plain close would make a cut-off response look complete.
      if (to instanceof net.Socket) to.resetAndDestroy()
      else to.destroy()
    })
    from.pipe(to)
  }
  follow(a, b)
  follow(b, a)
}

/**
 * The runtime's side of port forwarding for one connection: dials this
 * machine's loopback, only on ports this client opened. Everything belongs to
 * the connection and ends with it.
 */
export function serveForwarding(peer: RpcPeer, authorized: () => boolean, onTraffic: () => void = () => {}, onAllow: (port: number) => void = () => {}): { close(): void } {
  const ports = new Set<number>()
  const streams = new Map<number, { port: number; destroy(): void }>()
  const mux = new StreamMux((method, params) => {
    if (method === STREAM_METHODS.data) onTraffic()
    peer.notify(method, params)
  })
  let dialing = 0

  const require = (params: unknown): { port: number; host: string; id: number } => {
    if (!authorized()) throw new RpcError(RPC_ERRORS.unauthenticated, 'Send runtime.hello first')
    const { port, host, id } = (params ?? {}) as { port?: unknown; host?: unknown; id?: unknown }
    if (!isForwardablePort(port)) throw new RpcError(RPC_ERRORS.invalidParams, 'Port must be a number from 1 to 65535')
    return { port, host: typeof host === 'string' ? host : 'localhost', id: typeof id === 'number' ? id : -1 }
  }

  peer.handle(FORWARD_METHODS.allow, (params) => {
    const { port } = require(params)
    if (!ports.has(port) && ports.size >= MAX_PORTS) throw new RpcError(RPC_ERRORS.application, 'Too many forwarded ports')
    onAllow(port)
    ports.add(port)
    return undefined
  })
  peer.handle(FORWARD_METHODS.revoke, (params) => {
    const { port } = require(params)
    ports.delete(port)
    for (const stream of [...streams.values()]) if (stream.port === port) stream.destroy()
    return undefined
  })
  peer.handle(FORWARD_METHODS.connect, async (params, _peer, signal) => {
    const { port, host, id } = require(params)
    if (!ports.has(port)) throw new RpcError(RPC_ERRORS.application, `Port ${port} is not open for forwarding`)
    const addresses = loopbackAddresses(host)
    if (!addresses) throw new RpcError(RPC_ERRORS.invalidParams, 'Only loopback addresses can be forwarded')
    if (!Number.isSafeInteger(id) || id < 0 || mux.has(id)) throw new RpcError(RPC_ERRORS.invalidParams, 'Invalid stream id')
    if (mux.size + dialing >= MAX_STREAMS) throw new RpcError(RPC_ERRORS.application, 'Too many forwarded connections')
    dialing++
    let socket: net.Socket
    try {
      socket = await dial(addresses, port, signal)
    } finally {
      dialing--
    }
    if (signal.aborted || peer.isClosed || !ports.has(port) || mux.has(id)) {
      socket.destroy()
      throw new RpcError(RPC_ERRORS.cancelled, 'Cancelled')
    }
    socket.setNoDelay(true)
    const stream = mux.create(id)
    streams.set(id, { port, destroy: () => stream.destroy() })
    stream.once('close', () => streams.delete(id))
    // The client learns the stream exists from this reply; send nothing before it.
    setImmediate(() => splice(socket, stream))
    return undefined
  })
  for (const method of Object.values(STREAM_METHODS)) peer.onNotification(method, (params) => {
    if (method === STREAM_METHODS.data) onTraffic()
    mux.receive(method, params)
  })

  return { close: () => { ports.clear(); mux.close() } }
}

/** What a forwarder needs from a runtime connection; `RuntimeClient` provides it. */
export interface ForwardConnection {
  readonly state: string
  /** Changes with every connection, since opened ports and streams end with one. */
  readonly generation: number
  request(method: string, params: unknown, options?: RequestOptions): Promise<unknown>
  notifyRaw(method: string, params: unknown): void
  onNotification(method: string, handler: NotificationHandler): void
  onDisconnected(listener: () => void): () => void
  /** Keeps a planned switch to another route waiting while `busy` says so. */
  holdWhile?(busy: () => boolean): () => void
}

/** The client's side: opens ports on a runtime and dials them as streams. */
export class PortForwarder {
  private readonly mux: StreamMux
  private readonly ports = new Set<number>()
  private readonly allowed = new Map<number, Promise<unknown>>()
  private readonly byPort = new Map<number, Set<Duplex>>()
  private generation = -1
  private nextId = 1
  private readonly stopListening: () => void
  private readonly release: (() => void) | undefined

  constructor(private readonly connection: ForwardConnection) {
    this.mux = new StreamMux((method, params) => connection.notifyRaw(method, params))
    for (const method of Object.values(STREAM_METHODS)) connection.onNotification(method, (params) => this.mux.receive(method, params))
    this.release = connection.holdWhile?.(() => this.mux.size > 0)
    this.stopListening = connection.onDisconnected(() => {
      this.allowed.clear()
      this.mux.close()
    })
  }

  /** Lets `connect` reach a port, now and after a reconnect. */
  open(port: number): void {
    if (!isForwardablePort(port)) throw new RpcError(RPC_ERRORS.invalidParams, 'Port must be a number from 1 to 65535')
    this.ports.add(port)
  }

  close(port: number): void {
    if (!this.ports.delete(port)) return
    this.allowed.delete(port)
    for (const stream of this.byPort.get(port) ?? []) stream.destroy()
    if (this.connection.state === 'connected') void this.connection.request(FORWARD_METHODS.revoke, { port }).catch(() => {})
  }

  closeExcept(used: ReadonlySet<number>): void {
    for (const port of [...this.ports]) if (!used.has(port)) this.close(port)
  }

  isOpen(port: number): boolean {
    return this.ports.has(port)
  }

  async connect(port: number, host = 'localhost'): Promise<Duplex> {
    if (!this.ports.has(port)) throw new RpcError(RPC_ERRORS.application, `Port ${port} is not open for forwarding`)
    // A page should see a dead server now, not hang until the machine is back.
    if (this.connection.state !== 'connected') throw new RpcError(RPC_ERRORS.connectionClosed, 'The runtime is not connected')
    if (this.generation !== this.connection.generation) {
      this.generation = this.connection.generation
      this.allowed.clear()
    }
    const { generation } = this
    let allowed = this.allowed.get(port)
    if (!allowed) {
      allowed = this.connection.request(FORWARD_METHODS.allow, { port })
      this.allowed.set(port, allowed)
      allowed.catch(() => { if (this.allowed.get(port) === allowed) this.allowed.delete(port) })
    }
    await allowed
    if (generation !== this.connection.generation || !this.ports.has(port)) throw new RpcError(RPC_ERRORS.connectionClosed, 'The port was closed')
    const id = this.nextId++
    // Registered first: data can arrive in the same read as the reply.
    const stream = this.mux.create(id)
    stream.on('error', () => {})
    const siblings = this.byPort.get(port) ?? new Set<Duplex>()
    this.byPort.set(port, siblings.add(stream))
    stream.once('close', () => {
      siblings.delete(stream)
      if (!siblings.size && this.byPort.get(port) === siblings) this.byPort.delete(port)
    })
    try {
      await this.connection.request(FORWARD_METHODS.connect, { id, port, host }, { timeoutMs: 2 * DIAL_TIMEOUT_MS + 5_000 })
    } catch (error) {
      stream.destroy()
      throw error
    }
    if (stream.destroyed) throw new RpcError(RPC_ERRORS.connectionClosed, 'The connection closed')
    return stream
  }

  dispose(): void {
    for (const port of [...this.ports]) this.close(port)
    this.stopListening()
    this.release?.()
    this.mux.close('Port forwarding stopped')
  }
}
