import type { Duplex } from 'node:stream'
import { decodeFrame, encodeFrame, LineDecoder, UNDEFINED_RESULT } from './framing'

export const RPC_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  application: -32000,
  unauthenticated: -32001,
  connectionClosed: -32002,
  timeout: -32003,
  protocolMismatch: -32004,
  settingsConflict: -32010,
  /** LSP's RequestCancelled. */
  cancelled: -32800,
} as const

/** Either side may cancel a request it sent; the other side aborts the handler. */
export const CANCEL_REQUEST = '$/cancelRequest'

export interface RpcErrorData {
  /** The error's class name on the side that threw, e.g. `RemoteError`. */
  name?: string
  /** HTTP-style status carried by errors such as RemoteError. */
  status?: number
  [key: string]: unknown
}

export class RpcError extends Error {
  override name = 'RpcError'
  constructor(readonly code: number, message: string, readonly data?: RpcErrorData) {
    super(message)
  }
}

type Id = number | string

interface RequestMessage { jsonrpc: '2.0'; id: Id; method: string; params?: unknown }
interface NotificationMessage { jsonrpc: '2.0'; method: string; params?: unknown }
interface ResponseMessage { jsonrpc: '2.0'; id: Id | null; result?: unknown; error?: { code: number; message: string; data?: RpcErrorData } }

interface PendingEntry { resolve: (value: unknown) => void; reject: (error: Error) => void; timer?: ReturnType<typeof setTimeout> }

export type RpcHandler = (params: unknown, peer: RpcPeer, signal: AbortSignal) => unknown
export type NotificationHandler = (params: unknown, peer: RpcPeer) => void

export interface RequestOptions {
  timeoutMs?: number
  /** Aborting sends `$/cancelRequest` and rejects with a `cancelled` RpcError. */
  signal?: AbortSignal
}

function toErrorObject(error: unknown): { code: number; message: string; data?: RpcErrorData } {
  if (error instanceof RpcError) return { code: error.code, message: error.message, ...(error.data ? { data: error.data } : {}) }
  const message = error instanceof Error ? error.message : String(error)
  const data: RpcErrorData = {}
  if (error instanceof Error && error.name && error.name !== 'Error') data.name = error.name
  const status = (error as { status?: unknown } | null)?.status
  if (typeof status === 'number') data.status = status
  return { code: RPC_ERRORS.application, message, ...(Object.keys(data).length ? { data } : {}) }
}

/**
 * One end of a JSON-RPC 2.0 connection. Both ends can send requests: the
 * client calls the runtime, and the runtime calls back for capabilities only
 * a client has (the in-app browser, plugin work items).
 */
export class RpcPeer {
  private nextId = 1
  private readonly pending = new Map<Id, PendingEntry>()
  private readonly handlers = new Map<string, RpcHandler>()
  private readonly notificationHandlers = new Map<string, NotificationHandler>()
  private fallback: ((method: string, params: unknown, peer: RpcPeer, signal: AbortSignal) => unknown) | null = null
  private readonly incoming = new Map<Id, AbortController>()
  private closed = false

  constructor(private readonly write: (frame: string) => void) {}

  get isClosed(): boolean {
    return this.closed
  }

  handle(method: string, handler: RpcHandler): void {
    this.handlers.set(method, handler)
  }

  /** Handles any request method without a dedicated handler. */
  handleAny(handler: (method: string, params: unknown, peer: RpcPeer, signal: AbortSignal) => unknown): void {
    this.fallback = handler
  }

  onNotification(method: string, handler: NotificationHandler): void {
    this.notificationHandlers.set(method, handler)
  }

  request(method: string, params?: unknown, options: RequestOptions = {}): Promise<unknown> {
    if (this.closed) return Promise.reject(new RpcError(RPC_ERRORS.connectionClosed, 'Runtime connection is closed'))
    if (options.signal?.aborted) return Promise.reject(new RpcError(RPC_ERRORS.cancelled, `${method} was cancelled`))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const { signal } = options
      const onAbort = () => {
        if (!this.pending.has(id)) return
        this.finish(id)
        this.notify(CANCEL_REQUEST, { id })
        reject(new RpcError(RPC_ERRORS.cancelled, `${method} was cancelled`))
      }
      const entry: PendingEntry = {
        resolve: (value) => { signal?.removeEventListener('abort', onAbort); resolve(value) },
        reject: (error) => { signal?.removeEventListener('abort', onAbort); reject(error) },
      }
      if (options.timeoutMs) {
        entry.timer = setTimeout(() => {
          if (!this.pending.has(id)) return
          this.finish(id)
          this.notify(CANCEL_REQUEST, { id })
          entry.reject(new RpcError(RPC_ERRORS.timeout, `${method} timed out after ${options.timeoutMs} ms`))
        }, options.timeoutMs)
      }
      this.pending.set(id, entry)
      signal?.addEventListener('abort', onAbort, { once: true })
      this.send({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })
    })
  }

  /** Requests the other side sent that are still running here. */
  get inFlight(): number {
    return this.incoming.size
  }

  notify(method: string, params?: unknown): void {
    if (this.closed) return
    this.send({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) })
  }

  receive(line: string): void {
    let message: unknown
    try {
      message = decodeFrame(line)
    } catch {
      this.send({ jsonrpc: '2.0', id: null, error: { code: RPC_ERRORS.parse, message: 'Parse error' } })
      return
    }
    if (!message || typeof message !== 'object' || (message as { jsonrpc?: unknown }).jsonrpc !== '2.0') {
      this.send({ jsonrpc: '2.0', id: null, error: { code: RPC_ERRORS.invalidRequest, message: 'Invalid request' } })
      return
    }
    const candidate = message as Partial<RequestMessage & ResponseMessage>
    if (typeof candidate.method === 'string') {
      if (candidate.id === undefined && candidate.method === CANCEL_REQUEST) this.cancelIncoming((candidate.params as { id?: Id } | undefined)?.id)
      else if (candidate.id === undefined) this.dispatchNotification(candidate as NotificationMessage)
      else void this.dispatchRequest(candidate as RequestMessage)
      return
    }
    if (candidate.id !== undefined && candidate.id !== null) this.settle(candidate as ResponseMessage)
  }

  close(reason = 'Runtime connection closed'): void {
    if (this.closed) return
    this.closed = true
    for (const [id, entry] of this.pending) {
      if (entry.timer) clearTimeout(entry.timer)
      entry.reject(new RpcError(RPC_ERRORS.connectionClosed, reason))
      this.pending.delete(id)
    }
    // Work for a client that is gone has nobody to answer.
    for (const controller of this.incoming.values()) controller.abort(new RpcError(RPC_ERRORS.connectionClosed, reason))
    this.incoming.clear()
  }

  private finish(id: Id): void {
    const entry = this.pending.get(id)
    if (entry?.timer) clearTimeout(entry.timer)
    this.pending.delete(id)
  }

  private cancelIncoming(id: Id | undefined): void {
    if (id === undefined) return
    const controller = this.incoming.get(id)
    if (!controller) return
    this.incoming.delete(id)
    controller.abort(new RpcError(RPC_ERRORS.cancelled, 'Request cancelled'))
    this.send({ jsonrpc: '2.0', id, error: { code: RPC_ERRORS.cancelled, message: 'Request cancelled' } })
  }

  private send(message: RequestMessage | NotificationMessage | ResponseMessage): void {
    if (this.closed && !('result' in message || 'error' in message)) return
    try {
      this.write(encodeFrame(message))
    } catch (error) {
      console.error('[runtime-rpc] write failed:', error)
    }
  }

  private dispatchNotification(message: NotificationMessage): void {
    const handler = this.notificationHandlers.get(message.method)
    if (!handler) return
    try {
      handler(message.params, this)
    } catch (error) {
      console.error(`[runtime-rpc] notification ${message.method} failed:`, error)
    }
  }

  private async dispatchRequest(message: RequestMessage): Promise<void> {
    const handler = this.handlers.get(message.method)
    const controller = new AbortController()
    this.incoming.set(message.id, controller)
    // A cancelled request was already answered; its late result is dropped.
    const answerable = () => !this.closed && this.incoming.get(message.id) === controller
    try {
      let result: unknown
      if (handler) result = await handler(message.params, this, controller.signal)
      else if (this.fallback) result = await this.fallback(message.method, message.params, this, controller.signal)
      else throw new RpcError(RPC_ERRORS.methodNotFound, `Method not found: ${message.method}`)
      if (answerable()) this.send({ jsonrpc: '2.0', id: message.id, result: result === undefined ? UNDEFINED_RESULT : result })
    } catch (error) {
      if (answerable()) this.send({ jsonrpc: '2.0', id: message.id, error: toErrorObject(error) })
    } finally {
      if (this.incoming.get(message.id) === controller) this.incoming.delete(message.id)
    }
  }

  private settle(message: ResponseMessage): void {
    const entry = this.pending.get(message.id!)
    if (!entry) return
    this.pending.delete(message.id!)
    if (entry.timer) clearTimeout(entry.timer)
    if (message.error) entry.reject(new RpcError(message.error.code, message.error.message, message.error.data))
    else entry.resolve(message.result)
  }
}

/**
 * Connects a peer to a socket; the peer closes when the socket does. The end
 * of the readable side counts as closed, because nothing can answer after it,
 * and a stream that is already gone is reported on the next tick: its own
 * `close` event may have fired before anyone listened.
 */
export function attachPeer(socket: Duplex, onClose?: (error?: Error) => void, onData?: () => void): RpcPeer {
  const decoder = new LineDecoder()
  const peer = new RpcPeer((frame) => { if (!socket.destroyed) socket.write(frame) })
  let reported = false
  const finish = (error?: Error) => {
    if (reported) return
    reported = true
    peer.close(error?.message)
    onClose?.(error)
  }
  socket.on('error', finish)
  socket.on('close', () => finish())
  socket.on('end', () => {
    finish()
    socket.destroy()
  })
  if (socket.destroyed || socket.readableEnded) {
    process.nextTick(() => { finish(); socket.destroy() })
    return peer
  }
  socket.on('data', (chunk: Buffer) => {
    onData?.()
    let lines: string[]
    try {
      lines = decoder.push(chunk)
    } catch (error) {
      console.error('[runtime-rpc] dropping connection:', error)
      socket.destroy(error as Error)
      return
    }
    for (const line of lines) peer.receive(line)
  })
  return peer
}
