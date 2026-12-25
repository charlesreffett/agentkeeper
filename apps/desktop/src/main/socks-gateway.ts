import dns from 'node:dns/promises'
import net from 'node:net'
import type { Duplex } from 'node:stream'
import { loopbackAddresses, splice } from '@agentkeeper/runtime'

const HANDSHAKE_TIMEOUT_MS = 10_000
const REPLY = { ok: 0, failed: 1, notAllowed: 2, refused: 5, unsupportedCommand: 7, unsupportedAddress: 8 } as const

export interface GatewayRoutes {
  /** Dials a loopback port on the runtime's machine; rejects with `PortBlockedError` when it is not open. */
  loopback(host: string, port: number): Promise<Duplex>
  /** Test seam for names that resolve to a loopback address. */
  lookup?: (host: string) => Promise<Array<{ address: string; family: number }>>
}

export class PortBlockedError extends Error {
  override name = 'PortBlockedError'
}

/** Hosts that mean "this machine", including spellings Chromium does not treat as loopback. */
export function loopbackHost(host: string): string | null {
  const name = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (net.isIP(name)) {
    const canonical = net.isIPv6(name) ? new URL(`http://[${name}]`).hostname.slice(1, -1) : name
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical)
    if (mapped) {
      const [high, low] = [parseInt(mapped[1]!, 16), parseInt(mapped[2]!, 16)]
      return loopbackHost([high >> 8, high & 255, low >> 8, low & 255].join('.'))
    }
    // Connecting to an unspecified address reaches the connecting machine itself.
    if (canonical === '::' || canonical.startsWith('0.')) return 'localhost'
    return loopbackAddresses(canonical) ? canonical : null
  }
  return loopbackAddresses(name) ? name : null
}

class Reader {
  private buffer = Buffer.alloc(0)
  private waiting: { bytes: number; resolve: (chunk: Buffer) => void; reject: (error: Error) => void } | null = null
  private readonly onData = (chunk: Buffer) => { this.buffer = Buffer.concat([this.buffer, chunk]); this.serve() }
  private readonly onEnd = () => { this.waiting?.reject(new Error('closed')); this.waiting = null }

  constructor(private readonly socket: net.Socket) {
    socket.on('data', this.onData)
    socket.on('end', this.onEnd)
    socket.on('close', this.onEnd)
  }

  read(bytes: number): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      if (this.socket.destroyed) return reject(new Error('closed'))
      this.waiting = { bytes, resolve, reject }
      this.serve()
    })
  }

  /** Gives the socket back with whatever arrived early. */
  release(): void {
    this.socket.pause()
    this.socket.off('data', this.onData)
    this.socket.off('end', this.onEnd)
    this.socket.off('close', this.onEnd)
    if (this.buffer.length) this.socket.unshift(this.buffer)
  }

  private serve(): void {
    const { waiting } = this
    if (!waiting || this.buffer.length < waiting.bytes) return
    this.waiting = null
    const chunk = this.buffer.subarray(0, waiting.bytes)
    this.buffer = this.buffer.subarray(waiting.bytes)
    waiting.resolve(chunk)
  }
}

function connectOut(addresses: Array<{ address: string; family: number }>, host: string, port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({
      host, port, allowHalfOpen: true, autoSelectFamily: true,
      // The addresses that were checked, so a second lookup cannot answer differently.
      lookup: (_name, options, callback) => {
        if (options.all) (callback as (error: null, all: typeof addresses) => void)(null, addresses)
        else callback(null, addresses[0]!.address, addresses[0]!.family)
      },
    })
    socket.once('connect', () => { socket.off('error', reject); resolve(socket) })
    socket.once('error', reject)
  })
}

/**
 * A SOCKS5 proxy on this computer's loopback for the browser tabs of one
 * profile. Pages keep their own addresses: `localhost` leads to the runtime's
 * machine, and any other host is dialed from here as usual. Names are resolved
 * here too, so one that points at 127.0.0.1 cannot reach this computer.
 */
export class SocksGateway {
  private readonly sockets = new Set<net.Socket>()
  private readonly server = net.createServer({ allowHalfOpen: true }, (socket) => this.accept(socket))

  constructor(private readonly routes: GatewayRoutes) {}

  listen(): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(0, '127.0.0.1', () => {
        this.server.off('error', reject)
        this.server.on('error', (error) => console.error('[preview] gateway failed:', error))
        resolve((this.server.address() as net.AddressInfo).port)
      })
    })
  }

  /** Drops connections, including idle ones the browser keeps for reuse. */
  disconnect(): void {
    for (const socket of this.sockets) socket.destroy()
  }

  close(): void {
    this.disconnect()
    this.server.close()
  }

  private accept(socket: net.Socket): void {
    this.sockets.add(socket)
    socket.on('close', () => this.sockets.delete(socket))
    socket.on('error', () => {})
    socket.setNoDelay(true)
    const timer = setTimeout(() => socket.destroy(), HANDSHAKE_TIMEOUT_MS)
    const reader = new Reader(socket)
    void this.negotiate(socket, reader, () => clearTimeout(timer))
      .catch(() => socket.destroy())
      .finally(() => clearTimeout(timer))
  }

  private async negotiate(socket: net.Socket, reader: Reader, negotiated: () => void): Promise<void> {
    const [version, count] = await reader.read(2)
    // Also what turns away a web page sending HTTP to this port.
    if (version !== 5) { socket.destroy(); return }
    await reader.read(count!)
    socket.write(Buffer.from([5, 0]))
    const [, command, , type] = await reader.read(4)
    const host = await this.readHost(reader, type!)
    const port = host === null ? 0 : (await reader.read(2)).readUInt16BE(0)
    negotiated()
    const reply = (code: number) => Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0])
    if (host === null) { socket.end(reply(REPLY.unsupportedAddress)); return }
    if (command !== 1) { socket.end(reply(REPLY.unsupportedCommand)); return }
    let upstream: Duplex
    try {
      upstream = await this.dial(host, port)
    } catch (error) {
      socket.end(reply(error instanceof PortBlockedError ? REPLY.notAllowed : /ECONNREFUSED/.test(String(error)) ? REPLY.refused : REPLY.failed))
      return
    }
    if (socket.destroyed) { upstream.destroy(); return }
    reader.release()
    socket.write(reply(REPLY.ok))
    splice(socket, upstream)
  }

  private async readHost(reader: Reader, type: number): Promise<string | null> {
    if (type === 1) return [...await reader.read(4)].join('.')
    if (type === 3) return (await reader.read((await reader.read(1))[0]!)).toString('latin1')
    if (type !== 4) return null
    const bytes = await reader.read(16)
    return Array.from({ length: 8 }, (_, i) => bytes.readUInt16BE(i * 2).toString(16)).join(':')
  }

  private async dial(host: string, port: number): Promise<Duplex> {
    const local = loopbackHost(host)
    if (local) return this.routes.loopback(local, port)
    const lookup = this.routes.lookup ?? ((name: string) => dns.lookup(name, { all: true }))
    const addresses = await lookup(host)
    if (addresses.some(({ address }) => loopbackHost(address))) return this.routes.loopback('localhost', port)
    if (!addresses.length) throw new Error('ENOTFOUND')
    return connectOut(addresses, host, port)
  }
}
