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
} as const

export interface RpcErrorData {
  /** The error's class name on the side that threw, e.g. `RemoteError`. */
  name?: string
  /** HTTP-style status carried by errors such as RemoteError. */
  status?: number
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

export type RpcHandler = (params: unknown, peer: RpcPeer) => unknown
export type NotificationHandler = (params: unknown, peer: RpcPeer) => void

export interface RequestOptions {
  timeoutMs?: number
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
  private readonly pending = new Map<Id, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer?: ReturnType<typeof setTimeout> }>()
  private readonly handlers = new Map<string, RpcHandler>()
  private readonly notificationHandlers = new Map<string, NotificationHandler>()
  private fallback: ((method: string, params: unknown, peer: RpcPeer) => unknown) | null = null
  private closed = false

  constructor(private readonly write: (frame: string) => void) {}

  get isClosed(): boolean {
    return this.closed
  }

  handle(method: string, handler: RpcHandler): void {
    this.handlers.set(method, handler)
  }

  /** Handles any request method without a dedicated handler. */
  handleAny(handler: (method: string, params: unknown, peer: RpcPeer) => unknown): void {
    this.fallback = handler
  }

  onNotification(method: string, handler: NotificationHandler): void {
    this.notificationHandlers.set(method, handler)
  }

  request(method: string, params?: unknown, options: RequestOptions = {}): Promise<unknown> {
    if (this.closed) return Promise.reject(new RpcError(RPC_ERRORS.connectionClosed, 'Runtime connection is closed'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const entry: { resolve: (value: unknown) => void; reject: (error: Error) => void; timer?: ReturnType<typeof setTimeout> } = { resolve, reject }
      if (options.timeoutMs) {
        entry.timer = setTimeout(() => {
          this.pending.delete(id)
          reject(new RpcError(RPC_ERRORS.timeout, `${method} timed out after ${options.timeoutMs} ms`))
        }, options.timeoutMs)
      }
      this.pending.set(id, entry)
      this.send({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })
    })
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
      if (candidate.id === undefined) this.dispatchNotification(candidate as NotificationMessage)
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
    try {
      let result: unknown
      if (handler) result = await handler(message.params, this)
      else if (this.fallback) result = await this.fallback(message.method, message.params, this)
      else throw new RpcError(RPC_ERRORS.methodNotFound, `Method not found: ${message.method}`)
      if (!this.closed) this.send({ jsonrpc: '2.0', id: message.id, result: result === undefined ? UNDEFINED_RESULT : result })
    } catch (error) {
      if (!this.closed) this.send({ jsonrpc: '2.0', id: message.id, error: toErrorObject(error) })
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

/** Connects a peer to a socket; the peer closes when the socket does. */
export function attachPeer(socket: Duplex, onClose?: (error?: Error) => void): RpcPeer {
  const decoder = new LineDecoder()
  const peer = new RpcPeer((frame) => { if (!socket.destroyed) socket.write(frame) })
  socket.on('data', (chunk: Buffer) => {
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
  let reported = false
  const finish = (error?: Error) => {
    if (reported) return
    reported = true
    peer.close(error?.message)
    onClose?.(error)
  }
  socket.on('error', finish)
  socket.on('close', () => finish())
  return peer
}
