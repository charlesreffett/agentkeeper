import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import net from 'node:net'
import tls from 'node:tls'
import type { Duplex } from 'node:stream'
import type { TlsIdentity } from '../remote/certificate'
import { RateLimiter } from '../remote/rate-limit'
import { PING_MS, readLines, relayLabel, RELAY_PROTOCOL, serverName, SILENCE_MS, splice, writeLine, type FromRelay } from './protocol'

export interface RelayOptions {
  domain: string
  /** 0 picks a free port. */
  port: number
  /** Address to bind; every interface without one. */
  listen?: string
  identity: TlsIdentity
  /** Lets a runtime register. */
  key: string
  log?: (line: string) => void
  limits?: Partial<typeof LIMITS>
}

export interface Relay {
  readonly port: number
  close(): Promise<void>
}

const LIMITS = {
  connections: 4_096,
  perAddress: 128,
  runtimes: 512,
  /** Open visitors of one runtime. */
  visitors: 256,
  /** How long a connection may take to say what it wants, and a runtime to answer. */
  waitMs: 10_000,
  /** Devices and runtimes ping each other more often than this. */
  idleMs: 5 * 60_000,
}

interface Runtime { stream: Duplex; visitors: number; lastSeen: number }
interface Visit { runtime: Runtime; take: (stream: Duplex) => void }

const hash = (value: string) => createHash('sha256').update(value).digest()
/** IPv6 hands one customer a whole /64. */
function network(address: string): string {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '')
  if (!net.isIPv6(plain)) return plain
  const [head = '', tail] = plain.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  return [...left, ...Array<string>(Math.max(0, tail === undefined ? 0 : 8 - left.length - right.length)).fill('0'), ...right].slice(0, 4).join(':')
}

/** Passes connections to runtimes that dialed out to it. It never holds a key to what it carries. */
export async function startRelay(options: RelayOptions): Promise<Relay> {
  const { domain, log = () => {} } = options
  const limits = { ...LIMITS, ...options.limits }
  const secureContext = tls.createSecureContext({ ...options.identity, minVersion: 'TLSv1.3' }) // i18n-ignore: protocol
  const key = hash(options.key)
  const runtimes = new Map<string, Runtime>()
  const visits = new Map<string, Visit>()
  const open = new Set<net.Socket>()
  const perAddress = new Map<string, number>()
  const refusedKeys = new RateLimiter(20, 60_000)

  function visit(label: string, socket: net.Socket): void {
    const runtime = runtimes.get(label)
    if (!runtime || runtime.visitors >= limits.visitors) { socket.destroy(); return }
    const token = randomBytes(32).toString('base64url')
    runtime.visitors++
    socket.once('close', () => { runtime.visitors--; visits.delete(token) })
    const timer = setTimeout(() => socket.destroy(), limits.waitMs)
    visits.set(token, { runtime, take: (stream) => { clearTimeout(timer); splice(socket, stream) } })
    socket.once('close', () => clearTimeout(timer))
    writeLine(runtime.stream, { type: 'visit', token, address: (socket.remoteAddress ?? '').replace(/^::ffff:(?=\d+\.)/i, '') })
  }

  function serveRuntime(stream: Duplex, address: string): void {
    const refuse = (reason: Extract<FromRelay, { type: 'refused' }>['reason']) => {
      writeLine(stream, { type: 'refused', reason })
      stream.end()
      setTimeout(() => stream.destroy(), 1_000).unref()
      return false
    }
    const timer = setTimeout(() => stream.destroy(), limits.waitMs)
    stream.once('close', () => clearTimeout(timer))
    readLines(stream, (message) => {
      clearTimeout(timer)
      if (message.type === 'accept') {
        const waiting = typeof message.token === 'string' ? visits.get(message.token) : undefined
        if (!waiting) { stream.destroy(); return false }
        visits.delete(message.token as string)
        // Once readLines has put back what came after this line.
        queueMicrotask(() => waiting.take(stream))
        return false
      }
      if (message.type !== 'register') { stream.destroy(); return false }
      if (message.protocol !== RELAY_PROTOCOL) return refuse('protocol')
      if (!refusedKeys.take(address)) { stream.destroy(); return false }
      if (typeof message.key !== 'string' || !timingSafeEqual(hash(message.key), key)) return refuse('key')
      refusedKeys.refund(address)
      if (typeof message.secret !== 'string' || message.secret.length < 32) { stream.destroy(); return false }
      const label = relayLabel(message.secret)
      const before = runtimes.get(label)
      if (!before && runtimes.size >= limits.runtimes) return refuse('full')
      const runtime: Runtime = { stream, visitors: 0, lastSeen: Date.now() }
      runtimes.set(label, runtime)
      if (before) {
        writeLine(before.stream, { type: 'refused', reason: 'replaced' })
        before.stream.end()
      }
      stream.once('close', () => {
        if (runtimes.get(label) !== runtime) return
        runtimes.delete(label)
        log(`runtime ${label} disconnected`) // i18n-ignore: operator output
      })
      log(`runtime ${label} connected`) // i18n-ignore: operator output
      writeLine(stream, { type: 'registered' })
      queueMicrotask(() => readLines(stream, () => { runtime.lastSeen = Date.now(); return true }))
      return false
    })
  }

  function route(socket: net.Socket, address: string): void {
    let hello = Buffer.alloc(0)
    const timer = setTimeout(() => socket.destroy(), limits.waitMs)
    socket.once('close', () => clearTimeout(timer))
    const receive = (chunk: Buffer) => {
      hello = Buffer.concat([hello, chunk])
      const name = serverName(hello)
      if (name === undefined && hello.length <= 65_536) return
      clearTimeout(timer)
      socket.off('data', receive)
      socket.pause()
      if (!name) { socket.destroy(); return }
      socket.unshift(hello)
      if (name === domain) {
        const secure = new tls.TLSSocket(socket, { isServer: true, secureContext })
        secure.on('error', () => socket.destroy())
        // The wrapped socket no longer sees its own traffic.
        socket.setTimeout(0)
        secure.setTimeout(limits.idleMs, () => socket.destroy())
        serveRuntime(secure, address)
      } else if (name.endsWith(`.${domain}`)) visit(name.slice(0, -domain.length - 1), socket)
      else socket.destroy()
    }
    socket.on('data', receive)
  }

  const server = net.createServer({ noDelay: true, keepAlive: true }, (socket) => {
    socket.on('error', () => socket.destroy())
    const address = network(socket.remoteAddress ?? '')
    const count = perAddress.get(address) ?? 0
    if (open.size >= limits.connections || count >= limits.perAddress) { socket.destroy(); return }
    open.add(socket)
    perAddress.set(address, count + 1)
    socket.setTimeout(limits.idleMs, () => socket.destroy())
    socket.once('close', () => {
      open.delete(socket)
      const left = perAddress.get(address)! - 1
      if (left) perAddress.set(address, left)
      else perAddress.delete(address)
    })
    route(socket, address)
  })

  const heartbeat = setInterval(() => {
    for (const { stream, lastSeen } of runtimes.values()) {
      if (Date.now() - lastSeen > SILENCE_MS) stream.destroy()
      else writeLine(stream, { type: 'ping' })
    }
  }, PING_MS)
  heartbeat.unref()

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen({ port: options.port, ...(options.listen ? { host: options.listen } : {}) }, () => { server.off('error', reject); resolve() })
  })
  server.on('error', (error) => log(`listener error: ${error.message}`)) // i18n-ignore: operator output

  return {
    port: (server.address() as net.AddressInfo).port,
    close: async () => {
      clearInterval(heartbeat)
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      for (const socket of open) socket.destroy()
      await closed
    },
  }
}
