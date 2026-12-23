import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RuntimeClient, type RuntimeConnectionState } from './client'
import { EventLog, type LoggedEvent } from './event-log'
import { attachPeer, RPC_ERRORS } from './peer'
import { PROTOCOL_VERSION, RUNTIME_METHODS } from './protocol'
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

async function startServer(log = new EventLog({ capacity: 100 }), socketPath?: string) {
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

describe('runtime server and client', () => {
  it('serves calls mirroring IPC channels with their argument lists', async () => {
    const { socketPath } = await startServer()
    const { client } = startClient(socketPath)
    await client.start()
    expect(await client.call('echo', ['a', undefined, 3])).toEqual(['a', undefined, 3])
    await expect(client.call('nope')).rejects.toThrow('no nope')
  })

  it('refuses a client with the wrong token, before any other method', async () => {
    const { socketPath } = await startServer()
    const socket = net.connect(socketPath)
    const peer = attachPeer(socket)
    await new Promise((resolve) => socket.once('connect', resolve))
    await expect(peer.request('echo', [])).rejects.toMatchObject({ code: RPC_ERRORS.unauthenticated })
    await expect(peer.request(RUNTIME_METHODS.hello, { token: 'wrong', protocol: PROTOCOL_VERSION, client: { name: 'x', capabilities: [] } }))
      .rejects.toMatchObject({ code: RPC_ERRORS.unauthenticated })
    await until(() => socket.destroyed)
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
