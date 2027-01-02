import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Duplex, PassThrough } from 'node:stream'
import { clientProof } from './auth'
import { runStdioBridge } from './bridge'
import { proveRuntime, RuntimeClient, RuntimeIdentityError, RuntimePermanentError, RuntimeProtocolError, type RuntimeClientOptions, type RuntimeConnectionState } from './client'
import { openRawControl } from './cli/control'
import { DesktopLease } from './desktop-lease'
import { EventLog, type LoggedEvent } from './event-log'
import { resolveInstance } from './instance'
import { attachPeer, RPC_ERRORS, type RpcError } from './peer'
import { checkCompatibility, PROTOCOL_VERSION, RUNTIME_METHODS } from './protocol'
import { RuntimeServer } from './server'
import { runtimeSocketPath } from './socket'

const cleanup: Array<() => unknown> = []
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step()
})

function until(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const poll = () => {
      if (check()) return resolve()
      if (Date.now() - started > timeoutMs) return reject(new Error('timed out'))
      setTimeout(poll, 5)
    }
    poll()
  })
}

async function startServer(log = new EventLog({ capacity: 100 }), socketPath?: string, overrides: Partial<ConstructorParameters<typeof RuntimeServer>[0]> = {}) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ak-rt-'))
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const resolvedSocket = socketPath ?? runtimeSocketPath(dir)
  let seq = log.lastSeq
  const server = new RuntimeServer({
    token: 'secret',
    log,
    version: 'test',
    snapshot: () => ({ approvals: ['pending-1'], sessions: [], queues: {} }),
    call: (method, params, connection) => {
      if (method === 'echo') return params
      if (method === 'ask-client') return connection.request('client.browserTool', params)
      throw new Error(`no ${method}`)
    },
    ...overrides,
  })
  await server.listen(resolvedSocket)
  cleanup.push(() => server.close())
  const emit = (topic: string, payload: unknown = {}) => server.publish({ seq: ++seq, at: Date.now(), topic, payload })
  return { server, log, socketPath: resolvedSocket, emit }
}

function startClient(socketPath: string, topics = ['*'], token = 'secret') {
  const events: LoggedEvent[] = []
  const snapshots: unknown[] = []
  const states: RuntimeConnectionState[] = []
  const client = new RuntimeClient({
    endpoint: () => ({ socketPath, token }),
    client: { name: 'test', capabilities: ['browser'] },
    topics,
    onEvent: (event) => events.push(event),
    onSnapshot: (snapshot) => snapshots.push(snapshot),
    onStateChange: (state) => states.push(state),
    backoff: { initialMs: 10, maxMs: 40 },
  })
  cleanup.push(() => client.stop())
  return { client, events, snapshots, states }
}

/** Dials the test server; `sabotage` replaces the first connection with a broken one. */
function startDialing(socketPath: string, sabotage: (socket: net.Socket) => Promise<Duplex> | Duplex, options: Partial<RuntimeClientOptions> = {}) {
  const states: RuntimeConnectionState[] = []
  const dials: number[] = []
  const client = new RuntimeClient({
    dial: async () => {
      dials.push(Date.now())
      const socket = net.connect(socketPath)
      await new Promise<void>((resolve, reject) => { socket.once('connect', () => resolve()); socket.once('error', reject) })
      const stream = dials.length === 1 ? await sabotage(socket) : socket
      return { stream, close: () => stream.destroy() }
    },
    client: { name: 'test', capabilities: [] },
    topics: ['*'],
    onEvent: () => {},
    onSnapshot: () => {},
    backoff: { initialMs: 5, maxMs: 20 },
    ...options,
    onStateChange: (state, detail) => { states.push(state); options.onStateChange?.(state, detail) },
  })
  cleanup.push(() => client.stop())
  return { client, states, dials }
}

describe('reconnecting', () => {
  // A connection the bridge already authenticated, as `connect --stdio` hands over.
  async function startOpenServer(overrides: Partial<ConstructorParameters<typeof RuntimeServer>[0]> = {}) {
    const started = await startServer(undefined, undefined, overrides)
    const accept = (started.server as unknown as { accept(socket: net.Socket): void }).accept.bind(started.server)
    ;(started.server as unknown as { accept(socket: net.Socket): void }).accept = (socket) => {
      accept(socket)
      for (const connection of (started.server as unknown as { live: Set<{ authenticated: boolean }> }).live) connection.authenticated = true
    }
    return started
  }

  it('dials again when the stream closed before the client listened to it', async () => {
    const { socketPath } = await startOpenServer()
    const { client, dials } = startDialing(socketPath, async (socket) => {
      socket.destroy()
      await new Promise((resolve) => socket.once('close', resolve))
      return socket
    })
    await client.start()
    expect(dials).toHaveLength(2)
  })

  it('treats the end of the readable side as a lost connection', async () => {
    const { socketPath } = await startOpenServer()
    let output: PassThrough | null = null
    const { client, states } = startDialing(socketPath, (socket) => {
      output = new PassThrough()
      socket.on('data', (chunk) => output!.write(chunk))
      return Duplex.from({ readable: output, writable: socket })
    })
    await client.start()
    output!.end()
    await until(() => states.filter((state) => state === 'connected').length === 2)
  })

  describe('moving to another route', () => {
    async function connected(options: Partial<RuntimeClientOptions> = {}, server: Parameters<typeof startOpenServer>[0] = {}) {
      const { socketPath, emit, server: running } = await startOpenServer(server)
      const events: number[] = []
      const { client, states } = startDialing(socketPath, (socket) => socket, { onEvent: (event) => events.push(event.seq), ...options })
      await client.start()
      const dial = async () => {
        const stream = net.connect(socketPath)
        await new Promise<void>((resolve) => stream.once('connect', () => resolve()))
        return { stream, close: () => stream.destroy() }
      }
      return { client, states, events, emit, dial, running }
    }

    it('keeps every event, once, and never reports a lost connection', async () => {
      let during = () => {}
      const { client, states, events, emit, dial } = await connected({ validateHello: () => during() })
      const first = client.generation
      emit('before')
      // Between the checks and the subscription, when both connections are open.
      during = () => { emit('during'); emit('during') }
      const switching = client.switchTo(await dial())
      emit('started')
      expect(await switching).toBe(true)
      emit('after')
      await until(() => events.length >= 5)
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(events).toEqual([1, 2, 3, 4, 5])
      expect(client.generation).toBe(first + 1)
      expect(states).toEqual(['connecting', 'connected'])
      expect(await client.call('echo', ['still here'])).toEqual(['still here'])
    })

    it('fills in what a stalled connection never delivered', async () => {
      const { socketPath, emit } = await startOpenServer()
      const events: number[] = []
      let stalled = false
      const { client } = startDialing(socketPath, (socket) => {
        const output = new PassThrough()
        socket.on('data', (chunk) => { if (!stalled) output.write(chunk) })
        return Duplex.from({ readable: output, writable: socket })
      }, { onEvent: (event) => events.push(event.seq) })
      await client.start()
      emit('delivered')
      await until(() => events.length === 1)
      stalled = true
      emit('missed')
      emit('missed')
      const stream = net.connect(socketPath)
      await new Promise<void>((resolve) => stream.once('connect', () => resolve()))
      expect(await client.switchTo({ stream, close: () => stream.destroy() })).toBe(true)
      expect(events).toEqual([1, 2, 3])
      emit('live')
      await until(() => events.length === 4)
    })

    it('stays on the live connection when the new one is not the right runtime', async () => {
      let checks = 0
      const { client, states, dial } = await connected({ validateHello: () => { if (++checks > 1) throw new RuntimePermanentError('other runtime', 'identity-changed') } })
      const dialed = await dial()
      await expect(client.switchTo(dialed)).rejects.toThrow('other runtime')
      expect(dialed.stream.destroyed).toBe(true)
      expect(client.state).toBe('connected')
      expect(client.generation).toBe(1)
      expect(states).toEqual(['connecting', 'connected'])
      expect(await client.call('echo', [1])).toEqual([1])
    })

    it('stays on the live connection when the new one dies during the check', async () => {
      const { client, dial } = await connected()
      const dialed = await dial()
      dialed.stream.destroy()
      await expect(client.switchTo(dialed)).rejects.toThrow()
      expect(await client.call('echo', [1])).toEqual([1])
    })

    it('does not cut off a request or a held connection', async () => {
      let answer = (_value: unknown): void => {}
      const { client, dial } = await connected({}, { call: (method, params) => (method === 'slow' ? new Promise((resolve) => { answer = resolve }) : params) })
      const slow = client.call('slow')
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(await client.switchTo(await dial())).toBe(false)
      answer('done')
      expect(await slow).toBe('done')
      let held = true
      const release = client.holdWhile(() => held)
      expect(await client.switchTo(await dial())).toBe(false)
      held = false
      expect(await client.switchTo(await dial())).toBe(true)
      release()
    })
    it('reconnects as usual when the new connection drops later', async () => {
      const { client, states, dial } = await connected()
      const dialed = await dial()
      expect(await client.switchTo(dialed)).toBe(true)
      dialed.stream.destroy()
      await until(() => client.generation === 3)
      expect(states).toEqual(['connecting', 'connected', 'disconnected', 'connecting', 'connected'])
    })
  })

  it('survives a state listener that throws', async () => {
    const { socketPath } = await startOpenServer()
    const { client, states } = startDialing(socketPath, (socket) => { setTimeout(() => socket.destroy(), 50); return socket }, {
      onStateChange: (state) => { if (state === 'disconnected') throw new Error('Object has been destroyed') },
    })
    await client.start()
    await until(() => states.filter((state) => state === 'connected').length === 2)
  })

  it('abandons a dial that never settles', async () => {
    const { socketPath } = await startOpenServer()
    const { client, dials } = startDialing(socketPath, () => new Promise<Duplex>(() => {}), { attemptTimeoutMs: 60 })
    await client.start()
    expect(dials).toHaveLength(2)
  })

  it('drops a silent connection after a missed heartbeat, and at once on wake()', async () => {
    const { socketPath } = await startOpenServer()
    const mute = (after: { muted: boolean }) => (socket: net.Socket) => {
      const output = new PassThrough()
      socket.on('data', (chunk) => { if (!after.muted) output.write(chunk) })
      return Duplex.from({ readable: output, writable: socket })
    }
    const beat = { muted: false }
    const first = startDialing(socketPath, mute(beat), { heartbeat: { intervalMs: 30, timeoutMs: 30 } })
    await first.client.start()
    beat.muted = true
    await until(() => first.dials.length === 2)

    const slept = { muted: false }
    const second = startDialing(socketPath, mute(slept))
    await second.client.start()
    slept.muted = true
    second.client.wake(30)
    await until(() => second.states.filter((state) => state === 'connected').length === 2)
  })

  it('wake() skips the rest of a backoff', async () => {
    const { socketPath } = await startOpenServer()
    const { client, dials } = startDialing(socketPath, () => { throw new Error('host unreachable') }, { backoff: { initialMs: 60_000, maxMs: 60_000 } })
    const started = client.start()
    await until(() => client.state === 'disconnected')
    client.wake()
    await started
    expect(dials).toHaveLength(2)
  })

  it('stops on a permanent failure until reconnectNow()', async () => {
    const { socketPath } = await startOpenServer()
    const { client, dials } = startDialing(socketPath, () => { throw new RuntimePermanentError('denied', 'auth') })
    await expect(client.start()).rejects.toThrow('denied')
    client.wake()
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(dials).toHaveLength(1)
    client.reconnectNow()
    await client.start()
    expect(dials).toHaveLength(2)
  })

  it('never waits longer than the backoff cap, however often it failed', async () => {
    const delays: number[] = []
    let last = 0
    const client = new RuntimeClient({
      dial: async () => { if (last) delays.push(Date.now() - last); last = Date.now(); throw new Error('down') },
      client: { name: 'test', capabilities: [] }, topics: [], onEvent: () => {}, onSnapshot: () => {},
      backoff: { initialMs: 1, maxMs: 20 },
    })
    cleanup.push(() => client.stop())
    ;(client as unknown as { failures: number }).failures = 5_000
    void client.start().catch(() => {})
    await until(() => delays.length >= 5)
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(10)
    expect(client.state).not.toBe('failed')
  })

  it('tells the client which methods the runtime serves', async () => {
    const { socketPath } = await startServer(undefined, undefined, { methods: () => ['echo'] })
    const { client } = startClient(socketPath)
    await client.start()
    expect(client.supports('echo')).toBe(true)
    expect(client.supports('projects:check-folder')).toBe(false)
    expect(checkCompatibility(client.server!, ['echo', 'new'])).toEqual({ outdated: true, missing: ['new'] })
    expect(checkCompatibility(client.server!, ['echo'])).toEqual({ outdated: false, missing: [] })
    const old = startClient((await startServer()).socketPath)
    await old.client.start()
    expect(old.client.supports('anything')).toBe(true)
    expect(checkCompatibility(old.client.server!, ['echo'])).toEqual({ outdated: true, missing: null })
  })
})

describe('runtime server and client', () => {
  it('serves calls mirroring IPC channels with their argument lists', async () => {
    const { socketPath } = await startServer()
    const { client } = startClient(socketPath)
    await client.start()
    expect(await client.call('echo', ['a', undefined, 3])).toEqual(['a', undefined, 3])
    await expect(client.call('nope')).rejects.toThrow('no nope')
  })

  it('drops a connection that calls anything before authenticating', async () => {
    const { socketPath } = await startServer()
    const socket = net.connect(socketPath)
    const peer = attachPeer(socket)
    await new Promise((resolve) => socket.once('connect', resolve))
    await expect(peer.request('echo', [])).rejects.toMatchObject({ code: RPC_ERRORS.unauthenticated })
    await until(() => socket.destroyed)
  })

  it('refuses a client whose proof does not match the token', async () => {
    const { socketPath } = await startServer()
    const socket = net.connect(socketPath)
    const peer = attachPeer(socket)
    await new Promise((resolve) => socket.once('connect', resolve))
    const challenge = await peer.request(RUNTIME_METHODS.challenge, { nonce: 'ab'.repeat(16) }) as { nonce: string }
    const proof = clientProof('wrong', 'ab'.repeat(16), challenge.nonce)
    await expect(peer.request(RUNTIME_METHODS.hello, { proof, protocol: PROTOCOL_VERSION, client: { name: 'x', capabilities: [] } }))
      .rejects.toMatchObject({ code: RPC_ERRORS.unauthenticated })
    await until(() => socket.destroyed)
  })

  it('lets the client detect a socket that does not know the token', async () => {
    const { socketPath } = await startServer()
    const socket = net.connect(socketPath)
    const peer = attachPeer(socket)
    await new Promise((resolve) => socket.once('connect', resolve))
    await expect(proveRuntime(peer, 'not-the-token')).rejects.toBeInstanceOf(RuntimeIdentityError)
    socket.destroy()
  })

  it('reports a protocol mismatch clearly and stops retrying', async () => {
    const { socketPath } = await startServer(undefined, undefined, { protocol: PROTOCOL_VERSION + 1 })
    const { client, states } = startClient(socketPath)
    await expect(client.start()).rejects.toBeInstanceOf(RuntimeProtocolError)
    await expect(client.start()).rejects.toThrow(/speaks protocol 3/)
    expect(states.at(-1)).toBe('failed')
  })

  it('cancels a request in both directions and on disconnect', async () => {
    const aborted: string[] = []
    const { socketPath, server } = await startServer(undefined, undefined, {
      call: (method, _params, connection, signal) => {
        if (method === 'wait') {
          return new Promise((_resolve, reject) => signal.addEventListener('abort', () => { aborted.push('runtime'); reject(new Error('aborted')) }))
        }
        if (method === 'ask-and-cancel') {
          const controller = new AbortController()
          const pending = connection.request('client.wait', [], { signal: controller.signal })
          setTimeout(() => controller.abort(), 20)
          return pending.catch((error: RpcError) => error.code)
        }
        throw new Error(`no ${method}`)
      },
    })
    const { client } = startClient(socketPath)
    client.handle('client.wait', (_params, _peer, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => { aborted.push('client'); reject(new Error('aborted')) })
    }))
    await client.start()
    const controller = new AbortController()
    const call = client.call('wait', [], { signal: controller.signal })
    setTimeout(() => controller.abort(), 20)
    await expect(call).rejects.toMatchObject({ code: RPC_ERRORS.cancelled })
    await until(() => aborted.includes('runtime'))
    expect(await client.call('ask-and-cancel')).toBe(RPC_ERRORS.cancelled)
    await until(() => aborted.includes('client'))

    void client.call('wait').catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 20))
    for (const connection of (server as unknown as { live: Set<{ socket: net.Socket }> }).live) connection.socket.destroy()
    await until(() => aborted.filter((side) => side === 'runtime').length === 2)
  })

  it('updates what a client offers with a second hello', async () => {
    const { socketPath, server } = await startServer()
    const { client } = startClient(socketPath)
    await client.start()
    expect(server.clientWith('browser')).not.toBeNull()
    await client.updateClient({ name: 'test', capabilities: [] })
    expect(server.clientWith('browser')).toBeNull()
    expect(server.status().clients).toHaveLength(1)
  })

  it('bridge retries while a restarted runtime still has its predecessor\'s token on disk', async () => {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ak-br-'))
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }))
    const paths = resolveInstance(null, { platform: process.platform, env: { AGENTKEEPER_DATA_DIR: dir } })
    fs.mkdirSync(paths.runtimeDir, { recursive: true, mode: 0o700 })
    await startServer(undefined, paths.socketPath, { token: 'new-token' })
    fs.writeFileSync(path.join(paths.runtimeDir, 'agentkeeperd.token'), 'stale-token', { mode: 0o600 })
    fs.writeFileSync(path.join(paths.runtimeDir, 'agentkeeperd.lock'), JSON.stringify({ pid: process.pid, socketPath: paths.socketPath, version: 't', startedAt: 1 }))
    setTimeout(() => fs.writeFileSync(path.join(paths.runtimeDir, 'agentkeeperd.token'), 'new-token'), 600)
    const output = new PassThrough()
    const input = new PassThrough()
    const bridged = runStdioBridge({ paths, input, output, start: async () => {}, startTimeoutMs: 5_000 })
    const first = await new Promise<string>((resolve) => output.once('data', (chunk: Buffer) => resolve(chunk.toString())))
    expect(first).toContain(RUNTIME_METHODS.bridgeReady)
    input.end()
    expect(await bridged).toBe(0)
  })

  it('bridges stdio to the runtime without the client knowing the token', async () => {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ak-br-'))
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }))
    const paths = resolveInstance(null, { platform: process.platform, env: { AGENTKEEPER_DATA_DIR: dir } })
    fs.mkdirSync(paths.runtimeDir, { recursive: true, mode: 0o700 })
    let startedServer: Awaited<ReturnType<typeof startServer>> | null = null
    const toBridge = new PassThrough()
    const fromBridge = new PassThrough()
    const bridged = runStdioBridge({
      paths,
      input: toBridge,
      output: fromBridge,
      start: async () => {
        startedServer = await startServer(undefined, paths.socketPath, { token: 'bridge-token' })
        fs.writeFileSync(path.join(paths.runtimeDir, 'agentkeeperd.token'), 'bridge-token', { mode: 0o600 })
        fs.writeFileSync(path.join(paths.runtimeDir, 'agentkeeperd.lock'), JSON.stringify({ pid: process.pid, socketPath: paths.socketPath, version: 't', startedAt: 1 }))
      },
    })
    const first = await new Promise<string>((resolve) => fromBridge.once('data', (chunk: Buffer) => resolve(chunk.toString())))
    expect(first).toContain(RUNTIME_METHODS.bridgeReady)
    const stream = Duplex.from({ readable: fromBridge, writable: toBridge })
    const events: LoggedEvent[] = []
    const client = new RuntimeClient({
      dial: async () => ({ stream, close: () => stream.destroy() }),
      client: { name: 'ssh', capabilities: [] },
      topics: ['*'],
      onEvent: (event) => events.push(event),
      onSnapshot: () => {},
    })
    cleanup.push(() => client.stop())
    await client.start()
    expect(await client.call('echo', ['over', 'stdio'])).toEqual(['over', 'stdio'])
    startedServer!.emit('session.event', { n: 1 })
    await until(() => events.length === 1)
    toBridge.end()
    expect(await bridged).toBe(0)
  })

  it('streams events for subscribed topics only', async () => {
    const { socketPath, emit } = await startServer()
    const { client, events } = startClient(socketPath, ['session.*'])
    await client.start()
    emit('session.status', { s: 1 })
    emit('approvals.changed')
    emit('session.event', { s: 2 })
    await until(() => events.length === 2)
    expect(events.map((event) => event.topic)).toEqual(['session.status', 'session.event'])
  })

  it('replays what it missed after a reconnect', async () => {
    const { socketPath, emit, server } = await startServer()
    const { client, events, snapshots, states } = startClient(socketPath)
    await client.start()
    emit('session.event', { n: 1 })
    await until(() => events.length === 1)
    for (const connection of (server as unknown as { live: Set<{ socket: net.Socket }> }).live) connection.socket.destroy()
    await until(() => states.includes('disconnected'))
    emit('session.event', { n: 2 })
    emit('approvals.changed', { n: 3 })
    await until(() => events.length === 3)
    expect(events.map((event) => (event.payload as { n: number }).n)).toEqual([1, 2, 3])
    expect(snapshots).toEqual([])
    expect(client.lastSeq).toBe(3)
  })

  it('sends a snapshot when the client is behind the buffer', async () => {
    const log = new EventLog({ capacity: 2 })
    const { socketPath, emit, server } = await startServer(log)
    const { client, events, snapshots, states } = startClient(socketPath)
    await client.start()
    emit('session.event')
    await until(() => events.length === 1)
    for (const connection of (server as unknown as { live: Set<{ socket: net.Socket }> }).live) connection.socket.destroy()
    await until(() => states.includes('disconnected'))
    for (let i = 0; i < 5; i++) emit('session.event')
    await until(() => snapshots.length === 1)
    expect(snapshots[0]).toEqual({ approvals: ['pending-1'], sessions: [], queues: {} })
    expect(client.lastSeq).toBe(6)
    emit('session.status')
    await until(() => events.length === 2)
    expect(events[1]!.seq).toBe(7)
  })

  it('sends a snapshot to a client that knows a seq from another runtime', async () => {
    const { socketPath } = await startServer()
    const first = startClient(socketPath)
    ;(first.client as unknown as { seq: number }).seq = 500
    await first.client.start()
    expect(first.snapshots).toHaveLength(1)
    expect(first.client.lastSeq).toBe(0)
  })

  it('lets the runtime call back into a client capability', async () => {
    const { socketPath } = await startServer()
    const { client } = startClient(socketPath)
    client.handle('client.browserTool', (params) => ({ handledBy: 'client', params }))
    await client.start()
    expect(await client.call('ask-client', ['browser_open'])).toEqual({ handledBy: 'client', params: ['browser_open'] })
  })

  it('waits for the runtime to come back before failing a call', async () => {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ak-rt-'))
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }))
    const socketPath = runtimeSocketPath(dir)
    const { client } = startClient(socketPath)
    const started = client.start()
    const call = client.call('echo', ['late'])
    await new Promise((resolve) => setTimeout(resolve, 50))
    await startServer(undefined, socketPath)
    await started
    expect(await call).toEqual(['late'])
  })
})

describe('a runtime a desktop started', () => {
  it('replays only what an earlier run of the client missed', async () => {
    const { socketPath, emit } = await startServer()
    for (const topic of ['a', 'b', 'c']) emit(topic)
    const topics: string[] = []
    const client = new RuntimeClient({
      endpoint: () => ({ socketPath, token: 'secret' }), client: { name: 'desktop', capabilities: [] }, topics: ['*'], since: 2,
      onEvent: (event) => topics.push(event.topic), onSnapshot: () => topics.push('snapshot'),
    })
    cleanup.push(() => client.stop())
    await client.start()
    expect(topics).toEqual(['c'])
  })

  it('takes its lifetime from the desktop and reports it', async () => {
    const expired: string[] = []
    const desktop = new DesktopLease({ keepRunning: false, onExpired: () => expired.push('expired') })
    const { socketPath } = await startServer(undefined, undefined, { desktop, keepAwake: (enabled) => (enabled ? 'on' : 'off'), work: () => ({ sessions: 2, tasks: 1 }) })
    const { client } = startClient(socketPath)
    await client.start()
    await expect(client.request(RUNTIME_METHODS.lifetime, { keepRunning: true, pid: process.pid })).resolves.toMatchObject({ managed: true, keepRunning: true, keepAwake: 'off' })
    await expect(client.request(RUNTIME_METHODS.lifetime, { keepRunning: true, keepAwake: true, pid: process.pid })).resolves.toMatchObject({ keepAwake: 'on' })
    await expect(client.request(RUNTIME_METHODS.status, undefined)).resolves.toMatchObject({ desktop: { keepRunning: true }, work: { sessions: 2, tasks: 1 } })
    await expect(client.request(RUNTIME_METHODS.lifetime, { keepRunning: 'yes' })).rejects.toThrow('keepRunning')
    desktop.parentGone()
    expect(expired).toEqual([])
  })

  it('does not hand its lifetime to a desktop that did not start it', async () => {
    const { socketPath } = await startServer()
    const { client } = startClient(socketPath)
    await client.start()
    await expect(client.request(RUNTIME_METHODS.lifetime, { keepRunning: false, keepAwake: true, pid: process.pid })).resolves.toMatchObject({ managed: false, keepRunning: true, keepAwake: 'unavailable' })
  })

  it('answers status and shutdown across protocol versions, but only to someone with the token', async () => {
    let stopped = 0
    const { socketPath } = await startServer(undefined, undefined, { protocol: PROTOCOL_VERSION + 1, onShutdownRequest: () => { stopped++ } })
    await expect(openRawControl({ socketPath, token: 'wrong' })).rejects.toThrow()
    const control = await openRawControl({ socketPath, token: 'secret' })
    cleanup.push(() => control.close())
    await expect(control.peer.request(RUNTIME_METHODS.status)).resolves.toMatchObject({ protocol: PROTOCOL_VERSION + 1 })
    await expect(control.peer.request('echo', [])).rejects.toThrow('hello')
    await control.peer.request(RUNTIME_METHODS.shutdown)
    await until(() => stopped === 1)
  })

  it('fails a request to a desktop that quits instead of leaving it waiting', async () => {
    const { server, socketPath } = await startServer()
    const { client } = startClient(socketPath)
    client.handle('client.browserTool', () => new Promise(() => {}))
    await client.start()
    const pending = server.connections()[0]!.request('client.browserTool', [])
    client.stop()
    await expect(pending).rejects.toMatchObject({ code: RPC_ERRORS.connectionClosed })
  })
})
