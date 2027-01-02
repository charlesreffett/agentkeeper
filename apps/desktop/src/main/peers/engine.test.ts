import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { FileSecretsBackend } from '../secrets-file'
import { PeerEngine, type PeerOptions } from './engine'
import * as transport from './transport'

const dirs: string[] = []
const engines: PeerEngine[] = []
const project = { id: 'a'.repeat(64), name: 'Allowed' }
const other = { id: 'b'.repeat(64), name: 'Private' }
const harnesses = [{ id: 'codex', models: ['example'] }]
const list = async (runtime: PeerEngine) => (await runtime.request({ kind: 'list' })).state

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(engines.splice(0).map(engine => engine.stop()))
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

async function machine(owner = 'alice', profile = 'default') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peer-test-'))
  dirs.push(dir)
  const server = net.createServer()
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as net.AddressInfo).port
  await new Promise<void>(resolve => server.close(() => resolve()))
  const options: PeerOptions = {
    dir, host: { owner, profile, host: 'samehost' }, suggestedEndpoint: `https://127.0.0.1:${port}`,
    projects: () => [project, other], harnesses: async () => harnesses,
  }
  const open = async () => {
    const engine = await PeerEngine.open(options)
    engines.push(engine)
    return engine
  }
  const runtime = await open()
  const state = await list(runtime)
  expect(state.listening).toBe(false)
  return { runtime, options, open, ...state }
}
type Machine = Awaited<ReturnType<typeof machine>>

async function invite(a: Machine, b: Machine) {
  const response = await b.runtime.request({
    kind: 'invite', destinationId: b.identity.peerId, source: a.identity,
    endpoint: b.endpoint, projectIds: [project.id],
  })
  return { kind: 'accept', destination: b.identity, sourceId: a.identity.peerId, invitation: response.invitation! } as const
}

async function pair(a: Machine, b: Machine) {
  const response = await a.runtime.request(await invite(a, b))
  const link = response.state.links.find(link => link.peer.peerId === b.identity.peerId && link.direction === 'outbound')!
  expect(link.status).toBe('online')
  return link.id
}

async function wire(a: Machine, id: string) {
  const vault = new FileSecretsBackend({ dir: a.options.dir })
  const tls = JSON.parse((await vault.get('identity'))!)
  const file = fs.readFileSync(path.join(a.options.dir, 'links.json'), 'utf8')
  const record = JSON.parse(file).links.find((link: { grant: { id: string } }) => link.grant.id === id)
  const { credential, code } = JSON.parse((await vault.get(record.credentialRef))!)
  return { tls, credential, code, file, vault, ref: record.credentialRef }
}

it('persists directional grants across restarts and does not expose other projects or peers', async () => {
  const a = await machine()
  const b = await machine('bob')
  const c = await machine('bob', 'work')
  const id = await pair(a, b)
  await pair(b, c)
  await expect(b.runtime.request({ kind: 'test', linkId: id })).rejects.toThrow(/Inbound/)
  await a.runtime.stop()
  await b.runtime.stop()
  const source = await a.open()
  expect((await list(source)).identity).toEqual(a.identity)
  const test = { kind: 'test', linkId: id } as const
  expect((await source.request(test)).state.links[0]?.status).toBe('offline')
  const destination = await b.open()
  const result = await source.request(test)
  expect(result.capabilities).toEqual({ projects: [project], harnesses })
  expect(result.state.links).toHaveLength(1)
  expect(result.state.links[0]).toMatchObject({ status: 'online', peer: b.identity, lastContactAt: expect.any(Number) })
  expect(JSON.stringify(result)).not.toContain(c.identity.peerId)
  expect((await list(destination)).links.find(l => l.id === id)?.status).toBe('online')
  b.options.projects = () => [other]
  expect((await source.request(test)).capabilities?.projects).toEqual([])
})

it('allows a live grant when the issuer clock is behind the source', async () => {
  const a = await machine()
  const b = await machine()
  const offer = await invite(a, b)
  const payload = JSON.parse(Buffer.from(offer.invitation.slice(4), 'base64url').toString())
  // The origin sees a past timestamp while the issuer still has a live grant.
  payload.expires -= 12 * 60 * 60 * 1000
  const invitation = 'akp_' + Buffer.from(JSON.stringify(payload)).toString('base64url')
  const response = await a.runtime.request({ ...offer, invitation })
  expect(response.state.links[0]?.status).toBe('online')
})

it('rejects self links, aliases, wrong sources, expired and replayed invitations', async () => {
  const a = await machine()
  const b = await machine()
  const c = await machine()
  await expect(invite(a, a)).rejects.toThrow()
  const expired = await invite(a, b)
  const time = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000)
  await expect(a.runtime.request(expired)).rejects.toThrow()
  await a.runtime.request({ kind: 'forget', linkId: (await list(a.runtime)).links[0]!.id })
  expect((await list(b.runtime)).links).toEqual([])
  time.mockRestore()
  const offer = await invite(a, b)
  await expect(c.runtime.request({ ...offer, sourceId: c.identity.peerId })).rejects.toThrow()
  await a.runtime.request(offer)
  await expect(a.runtime.request(offer)).rejects.toThrow(/already used/)
  await expect(invite({ ...a, identity: { ...a.identity, host: 'alias' } }, b)).rejects.toThrow(/Duplicate/)
})

it('rejects owner calls, forwarding, replay, changed pins, versions and wrong source keys even with a credential', async () => {
  const a = await machine()
  const b = await machine()
  const c = await machine()
  const id = await pair(a, b)
  const { tls, credential, code, file } = await wire(a, id)
  for (const value of [file, JSON.stringify(await list(a.runtime)), JSON.stringify(await list(b.runtime))]) {
    expect(value).not.toContain(credential)
    expect(value).not.toContain(code)
    expect(value).not.toContain('PRIVATE KEY')
  }
  const request = { version: 1, id, credential, method: 'health' } as const
  const pin = b.identity.peerId
  const call = (extra: object) => transport.send(b.endpoint, pin, tls, { ...request, ...extra })
  for (const method of ['assign_sessions', 'list_projects', 'secrets.get', 'shell', 'runtime.call', 'list', 'invite']) {
    await expect(call({ method })).rejects.toThrow()
  }
  await expect(call({ method: 'discover', target: c.identity.peerId })).rejects.toThrow()
  await expect(call({ method: 'handshake', code })).rejects.toThrow()
  await expect(call({ version: 2 })).rejects.toThrow(/incompatible/)
  await expect(call({ credential: 'f'.repeat(64) })).rejects.toThrow()
  await expect(transport.send(b.endpoint, c.identity.peerId, tls, request)).rejects.toThrow(/incompatible/)
  const wrong = JSON.parse((await new FileSecretsBackend({ dir: c.options.dir }).get('identity'))!)
  await expect(transport.send(b.endpoint, pin, wrong, request)).rejects.toThrow()
})

it('recovers a lost handshake reply without replaying the invitation or duplicating a grant', async () => {
  const a = await machine()
  const b = await machine()
  const offer = await invite(a, b)
  const send = transport.send
  const spy = vi.spyOn(transport, 'send').mockImplementationOnce(async (...args) => {
    await send(...args)
    throw new Error('lost reply')
  })
  await expect(a.runtime.request(offer)).rejects.toThrow(/offline/)
  const result = await a.runtime.request(offer)
  expect(spy.mock.calls.map(call => call[3].method)).toEqual(['handshake', 'health'])
  expect(result.state.links[0]?.status).toBe('online')
  expect((await list(b.runtime)).links).toHaveLength(1)
})

it('cancels a live discovery on revoke and rejects reconnection', async () => {
  const a = await machine()
  const b = await machine()
  const id = await pair(a, b)
  let started!: () => void
  let finish!: () => void
  const running = new Promise<void>(resolve => { started = resolve })
  b.options.harnesses = () => new Promise(resolve => {
    started()
    finish = () => resolve(harnesses)
  })
  const test = { kind: 'test', linkId: id } as const
  const result = a.runtime.request(test)
  await running
  await b.runtime.request({ kind: 'revoke', linkId: id })
  finish()
  expect((await result).capabilities).toBeUndefined()
  expect((await a.runtime.request(test)).state.links[0]?.status).toBe('revoked')
})

it.each([true, false])('deletes the credential and reports remote confirmation when online=%s', async online => {
  const a = await machine()
  const b = await machine()
  const id = await pair(a, b)
  const { vault, ref } = await wire(a, id)
  if (!online) await b.runtime.stop()
  const result = await a.runtime.request({ kind: 'revoke', linkId: id })
  expect(result.revocationUnconfirmed).toBe(!online)
  expect(await vault.get(ref)).toBeNull()
  if (online) expect((await list(b.runtime)).links[0]?.status).toBe('revoked')
})

it('allows regrant after revoking the inbound grant left by a local forget', async () => {
  const a = await machine()
  const b = await machine()
  const id = await pair(a, b)
  const reverse = await pair(b, a)
  await a.runtime.request({ kind: 'forget', linkId: id })
  await expect(invite(a, b)).rejects.toThrow(/Duplicate/)
  await b.runtime.request({ kind: 'revoke', linkId: id })
  expect(await pair(a, b)).not.toBe(id)
  const result = await b.runtime.request({ kind: 'test', linkId: reverse })
  expect(result.capabilities?.projects).toEqual([project])
})

it('advertises the next available port if the default is occupied', async () => {
  const a = await machine()
  const b = await machine()
  vi.spyOn(transport, 'listen').mockRejectedValueOnce(Object.assign(new Error(), { code: 'EADDRINUSE' }))
    .mockResolvedValueOnce(async () => {})
  await invite(a, { ...b, endpoint: 'https://127.0.0.1:48736' })
  expect((await list(b.runtime)).endpoint).toBe('https://127.0.0.1:48737')
})
