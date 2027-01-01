import type { Duplex } from 'node:stream'
import { decodeFrame, encodeFrame, LineDecoder, MAX_FRAME_BYTES, UNDEFINED_RESULT } from './framing'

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
  tooLarge: -32005,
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

// Opt in per request so a pre-chunking client never mistakes the first
// piece for a complete result. Older servers ignore the extra field.
const MAX_RESPONSE_BYTES = 256 * 1024 * 1024
// A JSON string can expand to six bytes per UTF-16 code unit when escaped.
const CHUNK_CHARS = 4 * 1024 * 1024
const MAX_CHUNKS = MAX_RESPONSE_BYTES / CHUNK_CHARS

interface RequestMessage { chunkedResponses?: boolean; jsonrpc: '2.0'; id: Id; method: string; params?: unknown }
interface NotificationMessage { jsonrpc: '2.0'; method: string; params?: unknown }
interface ResponseMessage { chunk?: { index: number; count: number }; jsonrpc: '2.0'; id: Id | null; result?: unknown; error?: { code: number; message: string; data?: RpcErrorData } }

interface PendingEntry {
  partial?: { parts: string[]; count: number }
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer?: ReturnType<typeof setTimeout>
}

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
      try {
        this.writeFrame({ jsonrpc: '2.0', id, method, chunkedResponses: true, ...(params === undefined ? {} : { params }) })
      } catch (error) {
        this.finish(id)
        entry.reject(error instanceof Error ? error : new Error(String(error)))
      }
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

  /** Nothing is waiting for an answer in either direction. */
  get idle(): boolean {
    return !this.pending.size && !this.incoming.size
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

  private writeFrame(message: RequestMessage | NotificationMessage | ResponseMessage): void {
    const frame = encodeFrame(message)
    if (Buffer.byteLength(frame) - 1 > MAX_FRAME_BYTES) {
      throw new RpcError(RPC_ERRORS.tooLarge, 'RPC message exceeds the frame limit')
    }
    this.write(frame)
  }

  private respond(request: RequestMessage, result: unknown): void {
    const { id } = request
    const frame = encodeFrame({ jsonrpc: '2.0', id, result: result === undefined ? UNDEFINED_RESULT : result })
    const bytes = Buffer.byteLength(frame) - 1 // exclude the newline
    if (bytes <= MAX_FRAME_BYTES) return this.write(frame)
    if (request.chunkedResponses !== true || bytes > MAX_RESPONSE_BYTES) {
      const limit = request.chunkedResponses === true ? MAX_RESPONSE_BYTES : MAX_FRAME_BYTES
      throw new RpcError(RPC_ERRORS.tooLarge, `${request.method} response exceeds ${limit} bytes`)
    }
    // Split the encoded envelope so even a single huge event can travel intact.
    const payload = frame.slice(0, -1)
    const count = Math.ceil(payload.length / CHUNK_CHARS)
    for (let index = 0; index < count; index++) {
      const result = payload.slice(index * CHUNK_CHARS, (index + 1) * CHUNK_CHARS)
      this.writeFrame({ jsonrpc: '2.0', id, chunk: { index, count }, result })
    }
  }

  private send(message: NotificationMessage | ResponseMessage): void {
    if (this.closed && !('result' in message || 'error' in message)) return
    try {
      this.writeFrame(message)
    } catch (error) {
      // Handler errors can themselves contain large messages or attached data.
      if ('error' in message && error instanceof RpcError && error.code === RPC_ERRORS.tooLarge) {
        try {
          this.writeFrame({ jsonrpc: '2.0', id: message.id, error: { code: error.code, message: error.message } })
          return
        } catch (fallbackError) {
          console.error('[runtime-rpc] error response failed:', fallbackError)
          return
        }
      }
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
      if (answerable()) this.respond(message, result)
    } catch (error) {
      if (answerable()) this.send({ jsonrpc: '2.0', id: message.id, error: toErrorObject(error) })
    } finally {
      if (this.incoming.get(message.id) === controller) this.incoming.delete(message.id)
    }
  }

  private settle(message: ResponseMessage): void {
    const entry = this.pending.get(message.id!)
    if (!entry) return
    if (message.chunk !== undefined) {
      const { index, count } = message.chunk ?? {}
      const part = message.result
      const partial = entry.partial ??= { parts: [], count }
      if (!Number.isInteger(count) || count < 1 || count > MAX_CHUNKS || count !== partial.count ||
          index !== partial.parts.length || typeof part !== 'string' || part.length > CHUNK_CHARS) {
        this.finish(message.id!)
        entry.reject(new RpcError(RPC_ERRORS.invalidRequest, 'Invalid response chunk'))
        return
      }
      partial.parts.push(part)
      if (partial.parts.length < count) return
      this.finish(message.id!)
      try {
        const frame = partial.parts.join('')
        if (Buffer.byteLength(frame) > MAX_RESPONSE_BYTES) throw new Error()
        const response = decodeFrame(frame) as ResponseMessage
        if (response?.id !== message.id || response.jsonrpc !== '2.0' || !('result' in response)) throw new Error()
        entry.resolve(response.result)
      } catch {
        entry.reject(new RpcError(RPC_ERRORS.parse, 'Invalid chunked response'))
      }
      return
    }
    this.finish(message.id!)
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
