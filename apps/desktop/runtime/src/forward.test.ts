import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import type { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { RuntimeClient, type RuntimeClientOptions } from './client'
import { EventLog } from './event-log'
import { loopbackAddresses, PortForwarder } from './forward'
import { RuntimeServer } from './server'
import { runtimeSocketPath } from './socket'
import { STREAM_WINDOW_BYTES, StreamMux } from './stream-mux'

const cleanup: Array<() => unknown> = []
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step()
})

async function until(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

async function listen(onConnection: (socket: net.Socket) => void, host = '127.0.0.1'): Promise<{ port: number; sockets: Set<net.Socket> }> {
  const sockets = new Set<net.Socket>()
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => sockets.delete(socket))
    onConnection(socket)
  })
  await new Promise<void>((resolve) => server.listen(0, host, resolve))
  cleanup.push(() => { for (const socket of sockets) socket.destroy(); server.close() })
  return { port: (server.address() as net.AddressInfo).port, sockets }
}

interface Link { answersStatus: boolean; muted: boolean }

/** Sits between client and server, so a test can lose one kind of answer or all of them. */
async function relay(target: string, socketPath: string, link: Link): Promise<void> {
  const server = net.createServer((client) => {
    const upstream = net.connect(target)
    client.on('error', () => {}).on('close', () => upstream.destroy())
    upstream.on('error', () => {}).on('close', () => client.destroy())
    readline.createInterface({ input: client }).on('line', (line) => { if (link.answersStatus || !line.includes('"runtime.status"')) upstream.write(`${line}\n`) })
    upstream.on('data', (chunk) => { if (!link.muted) client.write(chunk) })
  })
  await new Promise<void>((resolve) => server.listen(socketPath, resolve))
  cleanup.push(() => { server.close() })
}

async function connected(options: Partial<RuntimeClientOptions> = {}, link?: Link, onForwardedTraffic?: () => void) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ak-fw-'))
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const socketPath = runtimeSocketPath(dir)
  const server = new RuntimeServer({
    token: 'secret', log: new EventLog({ capacity: 10 }), version: 'test', snapshot: () => ({}), call: (_method, params) => params,
    ...(onForwardedTraffic ? { onForwardedTraffic } : {}),
  })
  await server.listen(socketPath)
  cleanup.push(() => server.close())
  const clientPath = link ? `${socketPath}.r` : socketPath
  if (link) await relay(socketPath, clientPath, link)
  const client = new RuntimeClient({
    endpoint: () => ({ socketPath: clientPath, token: 'secret' }), client: { name: 'test', capabilities: [] }, topics: [], onEvent: () => {}, onSnapshot: () => {},
    backoff: { initialMs: 10, maxMs: 20 }, ...options,
  })
  await client.start()
  cleanup.push(() => client.stop())
  const forwarder = new PortForwarder(client)
  return { client, forwarder, server }
}

async function collect(stream: Duplex): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

describe('port forwarding', () => {
  it('holds the connection while a page is using a port', async () => {
    const { port } = await listen(() => {})
    const { client, forwarder } = await connected()
    forwarder.open(port)
    expect(client.idle).toBe(true)
    const stream = await forwarder.connect(port)
    expect(client.idle).toBe(false)
    stream.destroy()
    await until(() => client.idle)
  })

  it('carries a large response intact and delivers all of it after the server closes', async () => {
    const body = crypto.randomBytes(3 * 1024 * 1024)
    const { port } = await listen((socket) => { socket.end(body); socket.resume() })
    const { forwarder } = await connected()
    forwarder.open(port)
    const stream = await forwarder.connect(port)
    stream.end()
    expect((await collect(stream)).equals(body)).toBe(true)
  })

  it('keeps the response open after the client half-closes', async () => {
    const { port } = await listen((socket) => {
      const chunks: Buffer[] = []
      socket.on('data', (chunk) => chunks.push(chunk))
      socket.on('end', () => setTimeout(() => socket.end(`got ${Buffer.concat(chunks).toString()}`), 20))
    })
    const { forwarder } = await connected()
    forwarder.open(port)
    const stream = await forwarder.connect(port)
    stream.end('question')
    expect((await collect(stream)).toString()).toBe('got question')
  })

  it('reports traffic, but not an open port or an idle stream', async () => {
    const { port } = await listen((socket) => socket.pipe(socket))
    let traffic = 0
    const { forwarder } = await connected({}, undefined, () => { traffic++ })
    forwarder.open(port)
    const stream = await forwarder.connect(port)
    expect(traffic).toBe(0)
    stream.end('ping')
    expect((await collect(stream)).toString()).toBe('ping')
    expect(traffic).toBe(2)
  })

  it('runs many streams at once', async () => {
    const { port } = await listen((socket) => socket.pipe(socket))
    const { forwarder } = await connected()
    forwarder.open(port)
    await Promise.all(Array.from({ length: 60 }, async () => {
      const payload = crypto.randomBytes(50_000)
      const stream = await forwarder.connect(port)
      stream.end(payload)
      expect((await collect(stream)).equals(payload)).toBe(true)
    }))
  })

  it('a stream nobody reads stalls neither RPC nor other streams, and stops the sender', async () => {
    let sent = 0
    const { port } = await listen((socket) => {
      const chunk = Buffer.alloc(64 * 1024)
      const write = () => { while (sent < 200 * 1024 * 1024) { sent += chunk.length; if (!socket.write(chunk)) return void socket.once('drain', write) } }
      write()
    })
    const echo = await listen((socket) => socket.pipe(socket))
    const { client, forwarder } = await connected()
    forwarder.open(port)
    forwarder.open(echo.port)
    const stuck = await Promise.all(Array.from({ length: 5 }, () => forwarder.connect(port)))
    await new Promise((resolve) => setTimeout(resolve, 200))
    const started = Date.now()
    expect(await client.call('echo', ['still here'])).toEqual(['still here'])
    expect(Date.now() - started).toBeLessThan(500)
    const other = await forwarder.connect(echo.port)
    other.end(Buffer.alloc(1024 * 1024, 1))
    expect((await collect(other)).length).toBe(1024 * 1024)
    // Kernel socket buffers take some; the rest never leaves the server.
    expect(sent).toBeLessThan(40 * 1024 * 1024)
    for (const stream of stuck) stream.destroy()
  })

  it('dials only ports the client opened, and only loopback', async () => {
    const { port } = await listen((socket) => socket.end('secret'))
    const { client, forwarder } = await connected()
    await expect(forwarder.connect(port)).rejects.toThrow('not open')
    await expect(client.request('forward.connect', { id: 900, port, host: 'localhost' })).rejects.toThrow('not open')
    forwarder.open(port)
    await expect(forwarder.connect(port, '10.0.0.1')).rejects.toThrow('loopback')
    await expect(forwarder.connect(port, 'example.com')).rejects.toThrow('loopback')
    expect(() => forwarder.open(70_000)).toThrow()
    await expect(client.request('forward.allow', { port: '80' })).rejects.toThrow('Port')
  })

  it('closing a port ends its connections and refuses new ones', async () => {
    const { port, sockets } = await listen(() => {})
    const { client, forwarder } = await connected()
    forwarder.open(port)
    const stream = await forwarder.connect(port)
    await until(() => sockets.size === 1)
    forwarder.close(port)
    await until(() => stream.destroyed && sockets.size === 0)
    await expect(client.request('forward.connect', { id: 901, port })).rejects.toThrow('not open')
  })

  it('reports a port nothing listens on', async () => {
    const { port } = await listen(() => {})
    await cleanup.pop()!()
    const { forwarder } = await connected()
    forwarder.open(port)
    await expect(forwarder.connect(port)).rejects.toThrow(/ECONNREFUSED/)
  })

  it('drops both ends when the connection does, and works again after reconnecting', async () => {
    const { port, sockets } = await listen((socket) => socket.pipe(socket))
    const { client, forwarder } = await connected()
    forwarder.open(port)
    const stream = await forwarder.connect(port)
    await until(() => sockets.size === 1)
    client.reconnectNow()
    expect(stream.destroyed).toBe(true)
    await expect(forwarder.connect(port)).rejects.toThrow('not connected')
    await until(() => sockets.size === 0)
    await until(() => client.state === 'connected')
    const again = await forwarder.connect(port)
    again.end('hello')
    expect((await collect(again)).toString()).toBe('hello')
  })

  it('resets streams when a silent connection is given up, and forwards on the next one', async () => {
    const { port, sockets } = await listen((socket) => socket.pipe(socket))
    const link = { answersStatus: true, muted: false }
    const { client, forwarder } = await connected({}, link)
    forwarder.open(port)
    const stream = await forwarder.connect(port)
    const failed = new Promise<Error>((resolve) => stream.once('error', resolve))
    link.muted = true
    client.wake(30)
    expect(await failed).toMatchObject({ code: 'ECONNRESET' })
    link.muted = false
    await until(() => client.state === 'connected' && sockets.size === 0)
    expect(client.generation).toBe(2)
    const again = await forwarder.connect(port)
    again.end('hello')
    expect((await collect(again)).toString()).toBe('hello')
  })

  it('forwarded traffic answers a probe that gets no reply of its own', async () => {
    const { port } = await listen((socket) => {
      const timer = setInterval(() => socket.write('tick'), 5)
      socket.on('close', () => clearInterval(timer))
    })
    const link = { answersStatus: false, muted: false }
    const { client, forwarder } = await connected({ heartbeat: { intervalMs: 50, timeoutMs: 100 } }, link)
    forwarder.open(port)
    const stream = await forwarder.connect(port)
    stream.resume()
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(client.generation).toBe(1)
    expect(stream.destroyed).toBe(false)
    stream.destroy()
    await until(() => client.generation === 2)
  })

  it('a reset on one end resets the other', async () => {
    const { port, sockets } = await listen(() => {})
    const { forwarder } = await connected()
    forwarder.open(port)
    const stream = await forwarder.connect(port)
    await until(() => sockets.size === 1)
    for (const socket of sockets) socket.resetAndDestroy()
    await until(() => stream.destroyed)
  })
})

describe('StreamMux', () => {
  it('drops a stream whose sender ignores the window', () => {
    const sent: string[] = []
    const mux = new StreamMux((method) => sent.push(method))
    const stream = mux.create(1)
    stream.on('error', () => {})
    const data = Buffer.alloc(STREAM_WINDOW_BYTES / 2).toString('base64')
    for (let i = 0; i < 3; i++) mux.receive('forward.data', { id: 1, data })
    expect(stream.destroyed).toBe(true)
    expect(sent).toContain('forward.reset')
    expect(mux.size).toBe(0)
  })

  it('never puts more than the connection window on the wire', () => {
    let bytes = 0
    const mux = new StreamMux((method, params) => { if (method === 'forward.data') bytes += Buffer.from((params as { data: string }).data, 'base64').length }, { connectionWindow: 64 * 1024 })
    for (let id = 1; id <= 5; id++) mux.create(id).write(Buffer.alloc(100_000))
    expect(bytes).toBe(64 * 1024)
    mux.receive('forward.ack', { bytes: 10_000 })
    expect(bytes).toBe(64 * 1024 + 10_000)
  })
})

describe('loopbackAddresses', () => {
  it('accepts loopback names and literals only', () => {
    expect(loopbackAddresses('LOCALHOST')).toEqual(['127.0.0.1', '::1'])
    expect(loopbackAddresses('app.localhost')).toEqual(['127.0.0.1', '::1'])
    expect(loopbackAddresses('127.0.0.5')).toEqual(['127.0.0.5'])
    expect(loopbackAddresses('[::1]')).toEqual(['::1'])
    for (const host of ['0.0.0.0', '10.0.0.1', 'localhost.evil.com', '127.0.0.1.evil.com', '::ffff:10.0.0.1', '']) expect(loopbackAddresses(host)).toBeNull()
  })
})
