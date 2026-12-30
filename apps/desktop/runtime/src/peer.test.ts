import { describe, expect, it } from 'vitest'
import { LineDecoder, MAX_FRAME_BYTES } from './framing'
import { RPC_ERRORS, RpcError, RpcPeer } from './peer'

function pair(): [RpcPeer, RpcPeer] {
  let left!: RpcPeer
  let right!: RpcPeer
  left = new RpcPeer((frame) => setImmediate(() => right.receive(frame.trim())))
  right = new RpcPeer((frame) => setImmediate(() => left.receive(frame.trim())))
  return [left, right]
}

class RemoteError extends Error {
  override name = 'RemoteError'
  constructor(readonly status: number, message: string) { super(message) }
}

describe('RpcPeer', () => {
  it('answers requests and keeps null distinct from undefined', async () => {
    const [client, server] = pair()
    server.handle('add', (params) => (params as number[]).reduce((a, b) => a + b, 0))
    server.handle('nothing', () => undefined)
    server.handle('null', () => null)
    expect(await client.request('add', [1, 2, 3])).toBe(6)
    expect(await client.request('nothing')).toBeUndefined()
    expect(await client.request('null')).toBeNull()
  })

  it('carries the error message, class name, and status', async () => {
    const [client, server] = pair()
    server.handle('fail', () => { throw new RemoteError(409, 'busy') })
    const error = await client.request('fail').catch((e: unknown) => e) as RpcError
    expect(error).toBeInstanceOf(RpcError)
    expect(error.message).toBe('busy')
    expect(error.code).toBe(RPC_ERRORS.application)
    expect(error.data).toEqual({ name: 'RemoteError', status: 409 })
  })

  it('reports unknown methods', async () => {
    const [client] = pair()
    const error = await client.request('missing').catch((e: unknown) => e) as RpcError
    expect(error.code).toBe(RPC_ERRORS.methodNotFound)
  })

  it('lets either side call the other during a request', async () => {
    const [client, server] = pair()
    client.handle('client.capability', (params) => `client saw ${(params as string[])[0]}`)
    server.handle('ask', async (_params, peer) => peer.request('client.capability', ['x']))
    expect(await client.request('ask')).toBe('client saw x')
  })

  it('delivers notifications without a response', async () => {
    const [client, server] = pair()
    const seen = new Promise((resolve) => client.onNotification('tick', resolve))
    server.notify('tick', { n: 1 })
    expect(await seen).toEqual({ n: 1 })
  })

  it('rejects pending requests when closed, and times out', async () => {
    const [client, server] = pair()
    server.handle('slow', () => new Promise(() => {}))
    const pending = client.request('slow')
    client.close('gone')
    await expect(pending).rejects.toMatchObject({ code: RPC_ERRORS.connectionClosed })
    const [other, otherServer] = pair()
    otherServer.handle('slow', () => new Promise(() => {}))
    await expect(other.request('slow', [], { timeoutMs: 20 })).rejects.toMatchObject({ code: RPC_ERRORS.timeout })
  })

  it('answers malformed frames with a parse error', async () => {
    const frames: string[] = []
    const peer = new RpcPeer((frame) => frames.push(frame))
    peer.receive('{not json')
    expect(JSON.parse(frames[0]!)).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: RPC_ERRORS.parse } })
  })
})

describe('large RPC responses', () => {
  it('delivers a transcript over 64 MiB without breaking concurrent or subsequent calls', async () => {
    const decoder = new LineDecoder()
    let frames = 0
    const client = new RpcPeer(frame => server.receive(frame))
    const server = new RpcPeer(frame => {
      frames++
      for (const line of decoder.push(frame)) client.receive(line)
    })
    const text = 'a'.repeat(1024 * 1024 - 4) + '📖'
    const events = Array.from({ length: 65 }, () => ({ text }))
    server.handle('sessions:read', () => ({ events, date: new Date(123) }))
    server.handle('ping', () => 'pong')
    const read = client.request('sessions:read')
    await expect(client.request('ping')).resolves.toBe('pong')
    const value = await read as { events: typeof events; date: Date }
    expect(frames).toBeGreaterThan(2)
    expect(value.events.length).toBe(events.length)
    expect(value.events.every(event => event.text === text)).toBe(true)
    expect(value.date).toEqual(new Date(123))
    await expect(client.request('ping')).resolves.toBe('pong')
  }, 15000)

  it('returns a single error to a legacy caller instead of sending a partial result', async () => {
    const frames: string[] = []
    const server = new RpcPeer(frame => frames.push(frame))
    server.handle('large', () => 'x'.repeat(MAX_FRAME_BYTES))
    server.receive(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'large' }))
    await new Promise(resolve => setImmediate(resolve))
    expect(frames).toHaveLength(1)
    expect(JSON.parse(frames[0]!)).toMatchObject({ id: 1, error: { code: RPC_ERRORS.tooLarge } })
  })

  it('rejects out-of-order parts only for the affected request', async () => {
    const client = new RpcPeer(() => {})
    const read = client.request('sessions:read')
    const other = client.request('ping')
    client.receive(JSON.stringify({ jsonrpc: '2.0', id: 1, chunk: { index: 1, count: 2 }, result: 'bad' }))
    client.receive(JSON.stringify({ jsonrpc: '2.0', id: 2, result: 'pong' }))
    await expect(read).rejects.toMatchObject({ code: RPC_ERRORS.invalidRequest })
    await expect(other).resolves.toBe('pong')
  })
})
