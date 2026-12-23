import { describe, expect, it } from 'vitest'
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
