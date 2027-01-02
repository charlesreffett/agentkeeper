import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { LinkTarget, MachineLinkRequest, PeerRequest, PeerResponse } from '../shared/machine-links'
import { PEER_REQUEST_METHOD } from '../shared/runtime-protocol'
import { requestMachineLink } from './machine-links'
import { PeerEngine } from './peers/engine'
import { setRuntimeTransport } from './runtime-link'
import { setRuntimeDirectory } from './runtime-router'

const source = { runtimeId: 'local', peerId: 'a', endpoint: 'https://a:1234', projectIds: ['one'] }
const destination = { runtimeId: 'rt-bbbbbbbb', peerId: 'b', endpoint: 'https://b:1234', projectIds: ['two'] }
const link = { kind: 'link', source, destination, reverse: false } as const
const invitation = 'never-render-this'
const calls: [string, PeerRequest][] = []
const connected = new Set<string>()

function state({ peerId, endpoint }: LinkTarget) {
  return {
    identity: { peerId, owner: 'alice', host: 'same-host', profile: peerId },
    projects: [], links: [], endpoint, listening: false,
  }
}

function serve(target: LinkTarget, respond: (request: PeerRequest) => PeerResponse = () => ({ state: state(target), invitation })) {
  setRuntimeTransport(target.runtimeId, {
    async call(method, params) {
      expect(method).toBe(PEER_REQUEST_METHOD)
      expect(params).toHaveLength(1)
      const request = params[0] as PeerRequest
      calls.push([target.peerId, request])
      return respond(request)
    },
  })
}

beforeEach(() => {
  calls.length = 0
  for (const target of [source, destination]) {
    connected.add(target.runtimeId)
    serve(target)
  }
  setRuntimeDirectory({
    stateOf: id => connected.has(id) ? 'connected' : 'reconnecting',
    labelOf: id => id,
    connectedIds: () => [...connected],
  })
})

afterEach(() => {
  setRuntimeDirectory(null)
  for (const target of [source, destination]) setRuntimeTransport(target.runtimeId, null)
})

it('uses verified identities and asks only the destination to listen for a one-way grant', async () => {
  expect(await requestMachineLink(link)).toEqual({ state: state(source) })
  expect(calls).toEqual([
    ['a', { kind: 'list' }], ['b', { kind: 'list' }],
    ['b', { kind: 'invite', source: state(source).identity, destinationId: 'b', endpoint: destination.endpoint, projectIds: ['two'] }],
    ['a', { kind: 'accept', destination: state(destination).identity, sourceId: 'a', invitation }],
  ])
})

it('brokers the opposite scope separately and refreshes the source after both acknowledgements', async () => {
  expect(await requestMachineLink({ ...link, reverse: true })).toEqual({ state: state(source) })
  expect(calls.slice(4)).toEqual([
    ['a', { kind: 'invite', source: state(destination).identity, destinationId: 'a', endpoint: source.endpoint, projectIds: ['one'] }],
    ['b', { kind: 'accept', destination: state(source).identity, sourceId: 'b', invitation }],
    ['a', { kind: 'list' }],
  ])
})

it('requires destination support and forwards execution approval only for its direction', async () => {
  const execute = { ...link, reverse: true, destination: { ...destination, execution: true } }
  await expect(requestMachineLink(execute)).rejects.toThrow()
  expect(calls.every(([, request]) => request.kind === 'list')).toBe(true)
  serve(source, () => ({ state: { ...state(source), executionEnabled: false }, invitation }))
  serve(destination, () => ({ state: { ...state(destination), executionEnabled: true }, invitation }))
  await expect(requestMachineLink({ ...execute, destination: { ...execute.destination, projectIds: [] } })).rejects.toThrow()
  calls.length = 0
  await requestMachineLink(execute)
  expect(calls.slice(2, 6)).toMatchObject([
    ['b', { kind: 'invite', execution: true }], ['a', { kind: 'accept', execution: true }],
    ['a', { kind: 'invite' }], ['b', { kind: 'accept' }],
  ])
  for (const [, request] of calls.slice(4)) expect(request).not.toHaveProperty('execution')
})

it('preserves forward success if the reverse connection fails', async () => {
  serve(destination, request => {
    if (request.kind === 'accept') throw new Error(invitation)
    return { state: state(destination), invitation }
  })
  expect(await requestMachineLink({ ...link, reverse: true })).toEqual({ state: state(source), reverseFailed: true })
})

it('rejects renderer attempts to send owner RPCs or inject credentials', async () => {
  for (const kind of ['invite', 'accept', 'list']) {
    await expect(requestMachineLink({ kind, runtimeId: 'local', invitation } as unknown as MachineLinkRequest)).rejects.toThrow()
  }
  expect(calls).toEqual([])
})

it('rejects aliases, stale selections and disconnected owners before issuing any invitation', async () => {
  for (const peerId of ['a', 'changed']) {
    await expect(requestMachineLink({ ...link, destination: { ...destination, peerId } })).rejects.toThrow()
  }
  connected.delete(source.runtimeId)
  await expect(requestMachineLink(link)).rejects.toThrow()
  expect(calls.every(([, request]) => request.kind === 'list')).toBe(true)
})

it('does not send an invitation returned by an unexpected identity', async () => {
  serve(destination, request => ({ state: state(request.kind === 'invite' ? source : destination), invitation }))
  await expect(requestMachineLink(link)).rejects.toThrow('Could not grant access')
  expect(calls.some(([, request]) => request.kind === 'accept')).toBe(false)
})

it('reports an unreachable direct route without exposing the invitation', async () => {
  serve(source, request => {
    if (request.kind === 'accept') throw new Error('Machine link offline')
    return { state: state(source) }
  })
  await expect(requestMachineLink(link)).rejects.toThrow('cannot reach the destination directly')
})

it.each([
  ['listen EADDRINUSE: address already in use 10.211.55.5:1234', 'Port 1234 is already in use'],
  ['listen EADDRNOTAVAIL: address not available', 'HTTPS address'],
  ['listen EACCES: permission denied', 'permission to listen'],
  ['Unknown project scope', 'selected project'],
  ['Invalid peer HTTPS endpoint', 'HTTPS address'],
  ['Peer endpoint already configured', 'already listening'],
])('explains %s without passing through the remote error', async (message, expected) => {
  serve(destination, request => {
    if (request.kind === 'invite') throw new Error(message)
    return { state: state(destination) }
  })
  await expect(requestMachineLink(link)).rejects.toThrow(expected)
  expect(calls.some(([, request]) => request.kind === 'accept')).toBe(false)
})

it('discards pairing errors quoting the invitation', async () => {
  serve(source, request => {
    if (request.kind === 'accept') throw new Error(JSON.stringify(request))
    return { state: state(source) }
  })
  await expect(requestMachineLink(link)).rejects.toThrow(/^Could not grant access\. Check the HTTPS address and project access\.$/)
})

it.each(['list', 'test', 'forget', 'revoke'] as const)('forwards only the %s action and public response fields', async kind => {
  const action = kind === 'list' ? { kind } : { kind, linkId: 'raw-id' }
  const response = { state: state(destination), capabilities: { projects: [], harnesses: [] }, revocationUnconfirmed: true }
  serve(destination, () => ({ ...response, invitation, state: { ...response.state, invitation } }))
  expect(await requestMachineLink({ runtimeId: destination.runtimeId, ...action })).toEqual(response)
  expect(calls).toEqual([['b', action]])
})

it('pairs two real engines over loopback and returns only the scoped capabilities to the desktop', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-link-broker-'))
  const engines: PeerEngine[] = []
  const projects = [{ id: 'a'.repeat(64), name: 'allowed' }, { id: 'b'.repeat(64), name: 'private' }]
  const port = await new Promise<number>((resolve, reject) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const port = (server.address() as net.AddressInfo).port
      server.close(() => resolve(port))
    })
    server.on('error', reject)
  })
  async function open(runtimeId: string) {
    const engine = await PeerEngine.open({
      dir: path.join(dir, runtimeId),
      host: { owner: 'alice', host: 'same-host', profile: runtimeId },
      suggestedEndpoint: `https://127.0.0.1:${port}`,
      projects: () => projects,
      harnesses: async () => [],
    })
    engines.push(engine)
    setRuntimeTransport(runtimeId, {
      call: async (method, [request]) => {
        expect(method).toBe(PEER_REQUEST_METHOD)
        return engine.request(request as PeerRequest)
      },
    })
    const { state } = await requestMachineLink({ kind: 'list', runtimeId })
    return { runtimeId, peerId: state.identity.peerId, endpoint: state.endpoint, projectIds: [projects[0]!.id] }
  }
  try {
    const a = await open(source.runtimeId)
    const b = await open(destination.runtimeId)
    const busy = net.createServer()
    await new Promise<void>((resolve, reject) => {
      busy.once('error', reject)
      busy.listen(port, '127.0.0.1', resolve)
    })
    try {
      await expect(requestMachineLink({ kind: 'link', source: a, destination: b, reverse: false }))
        .rejects.toThrow(`Port ${port} is already in use`)
    } finally {
      await new Promise<void>(resolve => busy.close(() => resolve()))
    }
    const result = await requestMachineLink({ kind: 'link', source: a, destination: b, reverse: false })
    expect(JSON.stringify(result)).not.toContain('akp_')
    expect(result.state.listening).toBe(false)
    const linkId = result.state.links[0]!.id
    const tested = await requestMachineLink({ kind: 'test', runtimeId: a.runtimeId, linkId })
    expect(tested.capabilities?.projects).toEqual([projects[0]])
    await requestMachineLink({ kind: 'revoke', runtimeId: b.runtimeId, linkId })
    const revoked = await requestMachineLink({ kind: 'test', runtimeId: a.runtimeId, linkId })
    expect(revoked.state.links[0]?.status).toBe('revoked')
  } finally {
    await Promise.all(engines.map(engine => engine.stop()))
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

it('changes access on the destination first and gives the source the identical grant', async () => {
  const granted = [{ id: 'two', name: 'Two' }, { id: 'one', name: 'One' }]
  const record = { id: 'grant', projects: [], status: 'online', lastContactAt: null, execution: true }
  const end = (target: LinkTarget, peer: LinkTarget, direction: string, projects: unknown[] = []) => ({ state: {
    ...state(target), projects: [...granted].reverse(), grantUpdates: true, links: [{ ...record, direction, projects, peer: state(peer).identity }],
  } }) as unknown as PeerResponse
  serve(source, () => end(source, destination, 'outbound'))
  serve(destination, request => end(destination, source, 'inbound', request.kind === 'update' ? granted : []))
  const policy = { access: 'edit', shared: false, delegate: false } as const
  const change: MachineLinkRequest & { kind: 'update' } = {
    kind: 'update', linkId: 'grant', projectIds: ['one', 'two'], policy,
    source: { runtimeId: 'local', peerId: 'a' }, destination: { runtimeId: 'rt-bbbbbbbb', peerId: 'b' },
  }
  await requestMachineLink(change)
  expect(calls.map(([peer, request]) => [peer, request.kind])).toEqual([['a', 'list'], ['b', 'list'], ['b', 'update'], ['a', 'update'], ['a', 'test']])
  expect(calls[3]![1]).toEqual({ kind: 'update', linkId: 'grant', projects: granted, policy })

  await expect(requestMachineLink({ ...change, projectIds: ['gone'] })).rejects.toThrow('selected project')
  await expect(requestMachineLink({ ...change, policy: { ...policy, delegate: true } })).rejects.toThrow()
  serve(source, request => {
    if (request.kind === 'update') throw new Error('down')
    return end(source, destination, 'outbound')
  })
  await expect(requestMachineLink(change)).rejects.toThrow('Change Access again')
  serve(destination, () => ({ state: state(destination) }))
  calls.length = 0
  await expect(requestMachineLink(change)).rejects.toThrow('incompatible')
  expect(calls.every(([, request]) => request.kind === 'list')).toBe(true)
})
