import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { Socket } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { RemoteContext, RemoteDispatch, RemoteGitRequest, RemoteReply, RemoteRequest } from '../../shared/remote-assignment'
import { certificateFingerprint } from '../remote/certificate'
import { PeerEngine } from './engine'
import * as transport from './transport'

const project = { id: 'a'.repeat(64), name: 'allowed', repositoryId: 'c'.repeat(64) }
const privateProject = { id: 'b'.repeat(64), name: 'private' }
const harnesses = [{ id: 'stub', models: ['cached'] }]
const ids = { id: randomUUID(), workerSessionId: randomUUID() }
const reply: RemoteReply = { ...ids, status: 'running', result: null }
const cleanup: (() => Promise<void>)[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const stop of cleanup.splice(0)) await stop()
})

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-remote-'))
  let receive: Parameters<typeof transport.listen>[2]
  vi.spyOn(transport, 'listen').mockImplementation(async (_, __, handle) => {
    receive = handle
    return async () => {}
  })
  const send = vi.spyOn(transport, 'send').mockImplementation(async (_, __, tls, request) => {
    const socket = new Socket()
    try {
      const message = transport.message.parse(JSON.parse(JSON.stringify(request)))
      return transport.reply.parse(await receive(message, certificateFingerprint(tls.cert), socket))
    } finally { socket.destroy() }
  })
  const handleRemote = vi.fn(async (_context: RemoteContext, _request: RemoteRequest) => reply)
  const handleGit = vi.fn(async (_context: RemoteContext, request: RemoteGitRequest) => ({ id: request.id, have: [] }))
  const policy = { enabled: true, projects: [project, privateProject] }
  const open = (owner: string) => PeerEngine.open({
    dir: path.join(dir, owner), host: { owner, host: 'machine', profile: 'default' },
    suggestedEndpoint: 'https://example.com:4433', projects: () => policy.projects,
    activeWorkers: async () => 2, harnesses: async () => harnesses, executionEnabled: () => policy.enabled, handleRemote, handleGit,
  })
  const a = await open('source')
  const b = await open('destination')
  cleanup.push(async () => {
    await Promise.all([a.stop(), b.stop()])
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const source = (await a.request({ kind: 'list' })).state.identity
  const { identity: destination, endpoint } = (await b.request({ kind: 'list' })).state
  async function pair(execution = true, projectIds = [project.id], accept = execution) {
    const { invitation } = await b.request({
      kind: 'invite', source, destinationId: destination.peerId, endpoint, projectIds, execution,
    })
    const { state } = await a.request({
      kind: 'accept', sourceId: source.peerId, destination, invitation: invitation!, execution: accept,
    })
    expect(state.links[0]?.execution).toBe(execution)
    return state.links[0]!.id
  }
  const dispatch: RemoteDispatch = {
    ...ids, projectId: project.id, revision: 'a'.repeat(40), parentSessionId: 'parent',
    assignment: 'review', title: 'Review', isolation: 'shared', permissionMode: null,
    allowDelegation: false, harnessId: 'stub', route: [source.peerId], followUp: false,
  }
  return { a, b, pair, send, handleRemote, handleGit, source, destination, policy, dispatch }
}

it('rejects execution without a project, destination policy or matching approval', async () => {
  const { pair, policy } = await setup()
  await expect(pair(true, [])).rejects.toThrow()
  policy.enabled = false
  await expect(pair()).rejects.toThrow()
  policy.enabled = true
  await expect(pair(true, [project.id], false)).rejects.toThrow()
})

it('keeps discovery grants inert even with an authenticated assignment message', async () => {
  const { a, pair, send, handleRemote } = await setup()
  const id = await pair(false)
  expect(await a.remoteTargets()).toEqual([])
  const request = { ...ids, kind: 'status' } as const
  await expect(a.exchangeRemote(id, request)).rejects.toThrow()
  const [endpoint, pin, tls, health] = send.mock.calls.at(-1)!
  await expect(transport.send(endpoint, pin, tls, { ...health, method: 'assignment', request })).rejects.toThrow()
  expect(handleRemote).not.toHaveBeenCalled()
})

it('discovers only active scoped targets and binds each operation to its authenticated link', async () => {
  const { a, b, pair, handleRemote, source, destination, policy, dispatch } = await setup()
  const linkId = await pair()
  expect(await b.remoteTargets()).toEqual([])
  expect(await a.remoteTargets()).toEqual([{ linkId, peer: destination, sourceId: source.peerId, projects: [{ id: project.id, name: project.name }], harnesses }])
  expect(await a.exchangeRemote(linkId, { kind: 'dispatch', dispatch })).toEqual(reply)
  expect(handleRemote.mock.calls[0]?.[0]).toMatchObject({ linkId, source, destination, projects: [project] })
  for (const kind of ['status', 'cancel', 'ack'] as const) {
    expect(await a.exchangeRemote(linkId, { kind, ...ids })).toEqual(reply)
  }
  for (const invalid of [{ projectId: privateProject.id }, { route: [destination.peerId] }, { extra: true }]) {
    await expect(a.exchangeRemote(linkId, { kind: 'dispatch', dispatch: { ...dispatch, ...invalid } })).rejects.toThrow()
  }
  policy.projects = [privateProject]
  expect(await a.remoteTargets()).toEqual([])
  policy.projects = [project]
  policy.enabled = false
  expect(await a.remoteTargets()).toEqual([])
  await expect(a.exchangeRemote(linkId, { kind: 'status', ...ids })).rejects.toThrow()
  expect(handleRemote).toHaveBeenCalledTimes(4)
})

it('rejects mismatched responses and stops access during an in-flight revocation', async () => {
  const { a, b, pair, handleRemote } = await setup()
  const linkId = await pair()
  const status = { kind: 'status', ...ids } as const
  handleRemote.mockResolvedValueOnce({ ...reply, workerSessionId: randomUUID() })
  await expect(a.exchangeRemote(linkId, status)).rejects.toThrow()
  handleRemote.mockImplementationOnce(async context => {
    expect(context.authorized()).toBe(true)
    await b.request({ kind: 'revoke', linkId })
    expect(context.authorized()).toBe(false)
    return reply
  })
  await expect(a.exchangeRemote(linkId, status)).rejects.toThrow()
  await expect(a.exchangeRemote(linkId, status)).rejects.toThrow(/revoked/)
  expect(await a.remoteTargets()).toEqual([])
  expect(handleRemote).toHaveBeenCalledTimes(2)
})

it('moves commits only with an execution grant, inside its project scope', async () => {
  const offer = { kind: 'offer' as const, id: ids.id, projectId: project.id, commits: ['a'.repeat(40)] }
  const inert = await setup()
  const discovery = await inert.pair(false)
  await expect(inert.a.exchangeGit(discovery, offer)).rejects.toThrow()
  const [endpoint, pin, tls, health] = inert.send.mock.calls.at(-1)!
  await expect(transport.send(endpoint, pin, tls, { ...health, method: 'git', git: offer })).rejects.toThrow()
  expect(inert.handleGit).not.toHaveBeenCalled()

  const { a, b, pair, handleGit } = await setup()
  const linkId = await pair()
  expect(await a.exchangeGit(linkId, offer)).toEqual({ id: ids.id, have: [] })
  await expect(a.exchangeGit(linkId, { ...offer, projectId: privateProject.id })).rejects.toThrow()
  await expect(a.exchangeGit(linkId, { ...offer, commits: ['--upload-pack=x'] })).rejects.toThrow()
  await b.request({ kind: 'revoke', linkId })
  await expect(a.exchangeGit(linkId, offer)).rejects.toThrow(/revoked/)
  expect(handleGit).toHaveBeenCalledTimes(1)
})

it('enforces worktree and onward delegation restrictions on the receiving runtime', async () => {
  const { a, b, source, destination, dispatch, handleRemote } = await setup()
  const policy = { shared: false, delegate: false }
  const { invitation } = await b.request({ kind: 'invite', source, destinationId: destination.peerId,
    endpoint: 'https://example.com:4433', projectIds: [project.id], execution: true, policy })
  const accept = { kind: 'accept', sourceId: source.peerId, destination, invitation: invitation!, execution: true } as const
  await expect(a.request(accept)).rejects.toThrow()
  const id = (await a.request({ ...accept, policy })).state.links[0]!.id
  expect(await a.remoteTargets()).toMatchObject([{ activeWorkers: 2, projects: [project] }])
  await expect(a.exchangeRemote(id, { kind: 'dispatch', dispatch })).rejects.toThrow()
  dispatch.isolation = 'worktree'
  await expect(a.exchangeRemote(id, { kind: 'dispatch', dispatch: { ...dispatch, allowDelegation: true } })).rejects.toThrow()
  expect(handleRemote).not.toHaveBeenCalled()
  await a.exchangeRemote(id, { kind: 'dispatch', dispatch })
  expect(handleRemote).toHaveBeenCalledOnce()
})

it('expires idle grants even when background discovery succeeds', async () => {
  const { a, b, pair } = await setup()
  const time = Date.now()
  await pair()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(time + 29 * 86400000)
  await a.remoteTargets()
  clock.mockReturnValue(time + 31 * 86400000)
  for (const peer of [a, b]) expect((await peer.request({ kind: 'list' })).state.links[0]?.status).toBe('revoked')
})

it('changes a grant in place, refuses work in flight under the old one, and keeps the link', async () => {
  const { a, b, pair, handleRemote, dispatch } = await setup()
  const linkId = await pair()
  const status = { kind: 'status', ...ids } as const
  const terms = { kind: 'update', linkId, projects: [project], policy: { access: 'read', shared: false, delegate: false } } as const
  const change = { ...terms, projects: [...terms.projects] }

  handleRemote.mockImplementationOnce(async context => {
    expect(context.authorized()).toBe(true)
    await b.request(change)
    expect(context.authorized()).toBe(false)
    return reply
  })
  await expect(a.exchangeRemote(linkId, status)).rejects.toThrow()
  // Until the source holds the same terms, nothing gets through.
  await expect(a.exchangeRemote(linkId, status)).rejects.toThrow()

  expect((await a.request(change)).state.links).toMatchObject([{ id: linkId, policy: terms.policy }])
  expect(await a.exchangeRemote(linkId, status)).toEqual(reply)
  expect(handleRemote.mock.lastCall?.[0]).toMatchObject({ linkId, access: 'read' })
  await expect(a.exchangeRemote(linkId, { kind: 'dispatch', dispatch })).rejects.toThrow()
  expect((await a.request({ kind: 'test', linkId })).state.links[0]?.status).toBe('online')

  await expect(b.request({ ...change, projects: [{ id: 'f'.repeat(64), name: 'Unknown' }] })).rejects.toThrow()
  await expect(b.request({ ...change, projects: [] })).rejects.toThrow()
  await expect(b.request({ ...change, policy: { ...terms.policy, delegate: true } })).rejects.toThrow()
  await b.request({ kind: 'revoke', linkId })
  await expect(b.request(change)).rejects.toThrow()
})
