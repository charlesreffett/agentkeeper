import { Duplex } from 'node:stream'

export const STREAM_METHODS = {
  data: 'forward.data',
  /** The sender finished writing; the other direction stays open. */
  end: 'forward.end',
  reset: 'forward.reset',
  /** The reader consumed bytes of one stream, so its writer may send more. */
  credit: 'forward.credit',
  /** Bytes left the wire, whether or not anyone read them yet. */
  ack: 'forward.ack',
} as const

/** Small enough that an RPC frame never waits long behind one. */
const CHUNK_BYTES = 16 * 1024
/** Unread bytes one stream may hold on the receiving side. */
export const STREAM_WINDOW_BYTES = 256 * 1024
/**
 * Bytes all streams together may have on the wire. The connection is one FIFO
 * shared with RPC, so this bounds how long an approval can wait behind them.
 */
export const CONNECTION_WINDOW_BYTES = 512 * 1024
const ACK_BYTES = 64 * 1024

export type StreamNotify = (method: string, params: unknown) => void

export class StreamResetError extends Error {
  override name = 'StreamResetError'
  readonly code = 'ECONNRESET'
}

interface MuxOptions {
  streamWindow?: number
  connectionWindow?: number
}

/** One TCP-like stream carried over the RPC connection. */
export class MuxStream extends Duplex {
  /** Bytes the other side still accepts on this stream. */
  sendWindow: number
  outgoing: { chunk: Buffer; done: (error?: Error | null) => void } | null = null
  finishing: (() => void) | null = null
  private receiveWindow: number
  private readonly inbound: Buffer[] = []
  private wantsData = false
  private ended = false
  silent = false

  constructor(readonly id: number, private readonly mux: StreamMux, window: number) {
    super({ allowHalfOpen: true, highWaterMark: CHUNK_BYTES * 2 })
    this.sendWindow = window
    this.receiveWindow = window
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    if (!chunk.length) return done()
    this.outgoing = { chunk, done }
    this.mux.schedule(this)
  }

  override _final(done: () => void): void {
    this.mux.notifyEnd(this.id)
    done()
  }

  override _read(): void {
    this.wantsData = true
    this.drain()
  }

  override _destroy(error: Error | null, done: (error: Error | null) => void): void {
    this.inbound.length = 0
    this.mux.forget(this, !this.silent && !(this.readableEnded && this.writableFinished))
    const { outgoing } = this
    this.outgoing = null
    outgoing?.done(error ?? new StreamResetError('Stream closed'))
    done(error)
  }

  /** False when the sender ignored the window. */
  accept(chunk: Buffer): boolean {
    if (this.ended || chunk.length > this.receiveWindow) return false
    this.receiveWindow -= chunk.length
    this.inbound.push(chunk)
    this.drain()
    return true
  }

  acceptEnd(): void {
    this.ended = true
    this.drain()
  }

  private drain(): void {
    while (this.wantsData && this.inbound.length) {
      const chunk = this.inbound.shift()!
      this.receiveWindow += chunk.length
      this.mux.notifyCredit(this.id, chunk.length)
      this.wantsData = false
      if (this.push(chunk)) this.wantsData = true
    }
    if (this.ended && !this.inbound.length && !this.readableEnded && this.wantsData) {
      this.wantsData = false
      this.push(null)
    }
  }
}

/**
 * Many byte streams over one JSON-RPC connection, using notifications. Each
 * stream has its own window, so one nobody reads stops only itself; a second
 * window covers all of them and is refilled on arrival.
 */
export class StreamMux {
  private readonly streams = new Map<number, MuxStream>()
  private readonly queue = new Set<MuxStream>()
  private readonly streamWindow: number
  private readonly connectionWindow: number
  private inFlight = 0
  private unacknowledged = 0

  constructor(private readonly notify: StreamNotify, options: MuxOptions = {}) {
    this.streamWindow = options.streamWindow ?? STREAM_WINDOW_BYTES
    this.connectionWindow = options.connectionWindow ?? CONNECTION_WINDOW_BYTES
  }

  get size(): number {
    return this.streams.size
  }

  has(id: number): boolean {
    return this.streams.has(id)
  }

  create(id: number): MuxStream {
    if (this.streams.has(id)) throw new Error(`Stream ${id} already exists`)
    const stream = new MuxStream(id, this, this.streamWindow)
    this.streams.set(id, stream)
    return stream
  }

  receive(method: string, params: unknown): void {
    const message = (params ?? {}) as { id?: unknown; data?: unknown; bytes?: unknown }
    const stream = typeof message.id === 'number' ? this.streams.get(message.id) : undefined
    const bytes = typeof message.bytes === 'number' && Number.isInteger(message.bytes) && message.bytes > 0 ? message.bytes : 0
    switch (method) {
      case STREAM_METHODS.data: {
        const chunk = Buffer.from(typeof message.data === 'string' ? message.data : '', 'base64')
        // Also for a stream that is already gone, or the sender would stall.
        this.acknowledge(chunk.length)
        if (stream && !stream.accept(chunk)) stream.destroy(new StreamResetError('The other side sent more than its window'))
        return
      }
      case STREAM_METHODS.end:
        stream?.acceptEnd()
        return
      case STREAM_METHODS.reset:
        if (stream) {
          stream.silent = true
          stream.destroy(new StreamResetError('The other side closed the stream'))
        }
        return
      case STREAM_METHODS.credit:
        if (!stream) return
        stream.sendWindow = Math.min(this.streamWindow, stream.sendWindow + bytes)
        this.pump()
        return
      case STREAM_METHODS.ack:
        this.inFlight = Math.max(0, this.inFlight - bytes)
        this.pump()
    }
  }

  schedule(stream: MuxStream): void {
    this.queue.add(stream)
    this.pump()
  }

  notifyEnd(id: number): void {
    this.notify(STREAM_METHODS.end, { id })
  }

  notifyCredit(id: number, bytes: number): void {
    if (this.streams.has(id)) this.notify(STREAM_METHODS.credit, { id, bytes })
  }

  forget(stream: MuxStream, reset: boolean): void {
    if (this.streams.get(stream.id) !== stream) return
    this.streams.delete(stream.id)
    this.queue.delete(stream)
    if (reset) this.notify(STREAM_METHODS.reset, { id: stream.id })
  }

  /** The connection is gone: every stream breaks, and nothing is sent. */
  close(reason = 'The runtime connection closed'): void {
    for (const stream of [...this.streams.values()]) {
      stream.silent = true
      stream.destroy(new StreamResetError(reason))
    }
    this.queue.clear()
    this.inFlight = 0
    this.unacknowledged = 0
  }

  private acknowledge(bytes: number): void {
    if (!bytes) return
    const scheduled = this.unacknowledged > 0
    this.unacknowledged += bytes
    if (this.unacknowledged >= Math.min(ACK_BYTES, this.connectionWindow / 2)) this.flushAck()
    else if (!scheduled) setImmediate(() => this.flushAck())
  }

  private flushAck(): void {
    if (!this.unacknowledged) return
    const bytes = this.unacknowledged
    this.unacknowledged = 0
    this.notify(STREAM_METHODS.ack, { bytes })
  }

  // One chunk per stream per turn, so a bulk download shares the window.
  private pump(): void {
    let progress = true
    while (progress) {
      progress = false
      for (const stream of [...this.queue]) {
        const { outgoing } = stream
        if (!outgoing) { this.queue.delete(stream); continue }
        const room = Math.min(CHUNK_BYTES, stream.sendWindow, this.connectionWindow - this.inFlight)
        if (room <= 0) continue
        const part = outgoing.chunk.subarray(0, room)
        stream.sendWindow -= part.length
        this.inFlight += part.length
        progress = true
        this.queue.delete(stream)
        // A string, not a byte array: JSON.stringify would first expand a Buffer into numbers.
        this.notify(STREAM_METHODS.data, { id: stream.id, data: part.toString('base64') })
        if (part.length === outgoing.chunk.length) {
          stream.outgoing = null
          outgoing.done()
        } else {
          outgoing.chunk = outgoing.chunk.subarray(part.length)
          this.queue.add(stream)
        }
      }
    }
  }
}
