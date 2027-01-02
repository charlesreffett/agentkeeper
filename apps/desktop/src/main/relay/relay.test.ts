// @vitest-environment node
import dns from 'node:dns'
import net from 'node:net'
import tls from 'node:tls'
import type { Duplex } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { formatRelayLink, parseRelayLink, relayDomain, type RelayLink } from '../../shared/relay-link'
import { certificateFingerprint, createSelfSignedIdentity } from '../remote/certificate'
import { RelayClient, type RelayFailure } from './client'
import { relayLabel, serverName } from './protocol'
import { startRelay, type Relay, type RelayOptions } from './server'

const domain = 'relay.test'
const key = 'k'.repeat(43)
const identity = createSelfSignedIdentity([domain])
const own = createSelfSignedIdentity(['runtime'])
const cleanup: Array<() => unknown> = []

beforeEach(() => {
  // Every name below the relay's is this computer.
  vi.spyOn(dns, 'lookup').mockImplementation(((_name: string, options: { all?: boolean }, done: (...args: unknown[]) => void) => {
    if (options.all) done(null, [{ address: '127.0.0.1', family: 4 }])
    else done(null, '127.0.0.1', 4)
  }) as never)
})
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step()
  vi.restoreAllMocks()
})

async function relay(options: Partial<RelayOptions> = {}): Promise<Relay> {
  const started = await startRelay({ domain, port: 0, listen: '127.0.0.1', identity, key, ...options })
  cleanup.push(() => started.close())
  return started
}

/** A runtime that answers every visitor with what it was sent, over its own TLS. */
function runtime(port: number, options: { secret?: string; link?: Partial<RelayLink> } = {}) {
  const secret = options.secret ?? 's'.repeat(43)
  const states: string[] = []
  const failures: RelayFailure[] = []
  const addresses: string[] = []
  const client = new RelayClient({
    link: { domain, port, fingerprint: certificateFingerprint(identity.cert), key, ...options.link },
    secret,
    backoff: { initialMs: 10, maxMs: 50 },
    onState: (state, failure) => { states.push(state); if (failure) failures.push(failure.kind) },
    onVisitor: (stream, address) => {
      addresses.push(address)
      const secure = new tls.TLSSocket(stream as tls.TLSSocket, { isServer: true, ...own })
      secure.on('error', () => stream.destroy())
      secure.pipe(secure)
    },
  })
  cleanup.push(() => client.stop())
  return { client, states, failures, addresses, name: `${relayLabel(secret)}.${domain}`, connected: () => vi.waitFor(() => expect(states.at(-1)).toBe('connected')) }
}

async function visit(port: number, name: string): Promise<tls.TLSSocket> {
  const socket = tls.connect({ host: name, port, servername: name, rejectUnauthorized: false })
  cleanup.push(() => socket.destroy())
  await new Promise<void>((resolve, reject) => {
    socket.once('secureConnect', resolve)
    socket.once('error', reject)
    socket.once('close', () => reject(new Error('closed')))
  })
  return socket
}

async function echo(socket: Duplex, data: Buffer): Promise<Buffer> {
  const parts: Buffer[] = []
  const done = new Promise<void>((resolve) => {
    const receive = (part: Buffer) => {
      parts.push(part)
      if (Buffer.concat(parts).length >= data.length) { socket.off('data', receive); resolve() }
    }
    socket.on('data', receive)
  })
  socket.write(data)
  await done
  return Buffer.concat(parts)
}

it('reads a server name however the hello arrives', async () => {
  const hello = await new Promise<Buffer>((resolve) => {
    const server = net.createServer((socket) => { socket.on('error', () => {}); socket.once('data', (data) => { socket.destroy(); server.close(); resolve(data) }) })
    server.listen(0, '127.0.0.1', () => {
      tls.connect({ port: (server.address() as net.AddressInfo).port, host: '127.0.0.1', servername: 'Some.Relay.Test' }).on('error', () => {})
    })
  })
  for (let length = 0; length < hello.length; length++) expect(serverName(hello.subarray(0, length))).toBeUndefined()
  expect(serverName(hello)).toBe('some.relay.test')
  // The same message cut into two records.
  const body = hello.subarray(5)
  const record = (part: Buffer) => Buffer.concat([hello.subarray(0, 3), Buffer.from([part.length >> 8, part.length & 255]), part])
  expect(serverName(Buffer.concat([record(body.subarray(0, 2)), record(body.subarray(2))]))).toBe('some.relay.test')
  expect(serverName(Buffer.from('GET / HTTP/1.1\r\n'))).toBeNull()
  for (let at = 5; at < hello.length; at++) {
    const broken = Buffer.from(hello)
    broken[at] = 255
    expect(() => serverName(broken)).not.toThrow()
  }
})

it('carries connections that only the runtime can read', async () => {
  const { port } = await relay()
  const { name, connected, addresses } = runtime(port)
  await connected()
  const visitors = await Promise.all([visit(port, name), visit(port, name)])
  for (const visitor of visitors) {
    expect(certificateFingerprint(visitor.getPeerX509Certificate()!.raw)).toBe(certificateFingerprint(own.cert))
    const data = Buffer.alloc(3_000_000, `${visitor.localPort}`)
    expect((await echo(visitor, data)).equals(data)).toBe(true)
  }
  expect(addresses).toEqual(['127.0.0.1', '127.0.0.1'])
})

it('turns away names nobody registered, and connections without one', async () => {
  const { port } = await relay()
  const { connected } = runtime(port)
  await connected()
  for (const name of [`${relayLabel('other'.repeat(9))}.${domain}`, 'example.com', `a.b.${domain}`]) await expect(visit(port, name)).rejects.toThrow()
  await expect(new Promise((_resolve, reject) => tls.connect({ port, host: '127.0.0.1', rejectUnauthorized: false }).on('error', reject))).rejects.toThrow()
})

it('serves only holders of the key, and stops asking an impostor', async () => {
  const { port } = await relay()
  const stranger = runtime(port, { link: { key: 'x'.repeat(43) } })
  await vi.waitFor(() => expect(stranger.failures).toContain('key'))
  const misled = runtime(port, { link: { fingerprint: 'a'.repeat(64) } })
  await vi.waitFor(() => expect(misled.failures).toContain('certificate'))
  expect([...stranger.states, ...misled.states]).not.toContain('connected')
})

it('gives a name to the newest holder of its secret, and frees it', async () => {
  const lines: string[] = []
  const { port } = await relay({ log: (line) => lines.push(line) })
  const first = runtime(port)
  await first.connected()
  const second = runtime(port)
  await vi.waitFor(() => expect(first.failures).toContain('replaced'))
  first.client.stop()
  await second.connected()
  await echo(await visit(port, second.name), Buffer.from('hi'))
  second.client.stop()
  await vi.waitFor(() => expect(lines.at(-1)).toMatch(/disconnected$/))
  await expect(visit(port, second.name)).rejects.toThrow()
})

it('comes back after the relay restarts', async () => {
  const first = await relay()
  const { name, connected, failures } = runtime(first.port)
  await connected()
  await first.close()
  await vi.waitFor(() => expect(failures).toContain('unreachable'))
  await relay({ port: first.port })
  await connected()
  await echo(await visit(first.port, name), Buffer.from('hi'))
})

it('ends with the runtime, and limits idle, silent, and excess connections', async () => {
  const { port } = await relay({ limits: { visitors: 1, idleMs: 400, waitMs: 300 } })
  const { client, name, connected } = runtime(port)
  await connected()
  const busy = await visit(port, name)
  await expect(visit(port, name)).rejects.toThrow()
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => setTimeout(resolve, 120))
    await echo(busy, Buffer.from('still here'))
  }
  const silent = net.connect(port, '127.0.0.1')
  await new Promise((resolve) => silent.once('close', resolve))
  const closed = new Promise((resolve) => busy.once('close', resolve))
  client.stop()
  await closed
})

it('reads only complete links', () => {
  const link: RelayLink = { domain, port: 8443, fingerprint: 'a'.repeat(64), key }
  const text = formatRelayLink(link)
  expect(parseRelayLink(` ${text}\n`)).toEqual(link)
  for (const bad of ['', 'https://relay.test', `${text}&key=${key}`, text.replace('v=1', 'v=2'), text.replace('8443', '99999'), text.replace('relay.test', '10.0.0.1'), text.replace(key, 'short')]) {
    expect(parseRelayLink(bad), bad).toBeNull()
  }
  expect(relayDomain('Relay.Example.com.')).toBe('relay.example.com')
  for (const bad of ['relay', '10.0.0.1', '::1', 'a..b', '-a.b', 'a b.c']) expect(relayDomain(bad)).toBeNull()
})
