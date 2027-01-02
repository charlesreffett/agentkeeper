import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import fs from 'node:fs'
import type { TLSSocket } from 'node:tls'
import { RpcPeer } from '@agentkeeper/runtime'
import { WebSocket } from 'ws'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { isComputerLink, parseDesktopLink } from '../../shared/desktop-link'
import { PEER_REQUEST_METHOD } from '../../shared/runtime-protocol'
import { IPC_CHANNELS, type AccessLevel, type DeviceScope } from '../../shared/ipc-contract'

const dir = vi.hoisted(() => `${process.env.TMPDIR ?? '/tmp'}/ak-devices-${process.pid}`)
const seen = vi.hoisted(() => ({ ceiling: undefined as unknown, caller: undefined as unknown }))

vi.mock('../runtime/environment', () => ({ runtimePaths: () => ({ userData: dir, temp: dir }), runtimeInfo: () => ({ version: '1.2.3', packaged: false }) }))
vi.mock('./service', async () => {
  const { accessCeiling } = await import('../access-ceiling')
  const { callingDevice } = await import('./caller')
  return {
    listSessions: () => [{ localId: 's1' }],
    createSession: async () => { seen.ceiling = accessCeiling(); seen.caller = callingDevice()?.id; return { sessionId: 'new' } },
    beginHarnessUpdate: () => ({ started: true }),
  }
})

import { getDb, getRawSqlite, initDb } from '../db/index'
import { remoteDevices } from '../db/schema'
import { emit } from '../runtime/events'
import { certificateFingerprint, createSelfSignedIdentity } from './certificate'
import { setDeviceRuntimeHandlers } from './device-methods'
import { authText, newDeviceNonce, pairProof, pairText, secretKey } from './device-protocol'
import { startDevicePushes, upgradeDevice } from './device-server'
import * as devices from './devices'
import { createListener, type Listener } from './listener'
import { createCode, hasLiveCode } from './pairing'
import { RateLimiter } from './rate-limit'
import { listAudit } from './tokens'

let listener: Listener
let plain: Listener
let fingerprint: string
const open: WebSocket[] = []

// Many cases share this process; the limits have their own tests.
const limit = vi.spyOn(RateLimiter.prototype, 'take')

beforeAll(async () => {
  limit.mockReturnValue(true)
  fs.mkdirSync(dir, { recursive: true })
  await initDb(dir, 'test')
  const identity = createSelfSignedIdentity(['127.0.0.1', 'localhost'])
  fingerprint = certificateFingerprint(identity.cert)
  const request = (_req: unknown, res: { end(): void }) => res.end()
  listener = await createListener({ mode: 'loopback', port: 0, tls: { kind: 'self-signed' }, selfSignedIdentity: async () => identity }, {
    request, upgrade: (req, socket, head, context) => upgradeDevice(req, socket, head, context, fingerprint),
  })
  plain = await createListener({ mode: 'loopback', port: 0 }, {
    request, upgrade: (req, socket, head, context) => upgradeDevice(req, socket, head, context, fingerprint),
  })
  startDevicePushes()
})
afterEach(() => { for (const ws of open.splice(0)) ws.terminate() })
afterAll(async () => {
  await listener.close()
  await plain.close()
  getRawSqlite().close()
  fs.rmSync(dir, { recursive: true, force: true })
})

interface Key { publicKey: string; privateKey: KeyObject }

function newKey(): Key {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return { publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'), privateKey }
}
const signed = (key: Key, text: string) => sign('sha256', Buffer.from(text), key.privateKey).toString('base64url')

async function connect(options: { url?: string; headers?: Record<string, string> } = {}) {
  const ws = new WebSocket(options.url ?? `wss://127.0.0.1:${listener.port}/device`, { rejectUnauthorized: false, headers: options.headers })
  open.push(ws)
  const closed = new Promise<number>((resolve) => ws.once('close', resolve))
  let served = ''
  ws.once('upgrade', (response) => { served = (response.socket as TLSSocket).getPeerCertificate().fingerprint256?.replaceAll(':', '').toLowerCase() ?? '' })
  await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject) })
  const peer = new RpcPeer((frame) => ws.send(frame))
  ws.on('message', (data) => peer.receive(String(data)))
  ws.on('close', () => peer.close())
  const call = (method: string, params?: unknown) => peer.request(method, params, { timeoutMs: 5_000 })
  const hello = async () => {
    const clientNonce = newDeviceNonce()
    const { nonce } = await call('device.hello', { nonce: clientNonce, protocol: 1 }) as { nonce: string }
    return { fingerprint: served, clientNonce, serverNonce: nonce }
  }
  return { ws, peer, call, hello, closed, served: () => served }
}

type Welcome = { device: { id: string; scopes: DeviceScope[]; maxAccess: AccessLevel }; runtime: { identity: string } }

const split = (code: string) => { const [id, secret] = code.slice('akp_'.length).split('.') as [string, string]; return { id, secret } }

async function pairWith(code: string, key = newKey(), change: (request: Record<string, unknown>) => void = () => {}) {
  const connection = await connect()
  const binding = await connection.hello()
  const { id, secret } = split(code)
  const text = pairText(binding, id, key.publicKey)
  const request = { codeId: id, name: 'My phone', publicKey: key.publicKey, proof: pairProof(secretKey(secret), text).toString('base64url'), signature: signed(key, text) }
  change(request)
  return { ...connection, key, welcome: await connection.call('device.pair', request) as Welcome }
}

async function signIn(deviceId: string, key: Key) {
  const connection = await connect()
  const binding = await connection.hello()
  return { ...connection, welcome: await connection.call('device.authenticate', { deviceId, signature: signed(key, authText(binding, deviceId)) }) as Welcome }
}

const control = () => createCode({ scopes: ['read', 'control'], maxAccess: 'ask' }, 'owner').code
const admin = () => createCode({ scopes: ['read', 'control', 'admin'], maxAccess: 'full' }, 'owner').code
const wrongCode = 'wrong, used, or expired'
const status = (code: number) => expect.objectContaining({ data: expect.objectContaining({ status: code }) })

describe('pairing', () => {
  it('registers a key once and signs in with it afterwards', async () => {
    const code = control()
    const { welcome, key, call } = await pairWith(code)
    expect(welcome.device).toMatchObject({ scopes: ['read', 'control'], maxAccess: 'ask' })
    expect(welcome.runtime.identity).toMatch(/.+@.+/)
    expect(await call('sessions.list')).toEqual([{ localId: 's1' }])
    const again = await signIn(welcome.device.id, key)
    expect(again.welcome.device.id).toBe(welcome.device.id)
    expect(JSON.stringify(getDb().select().from(remoteDevices).all())).not.toContain(split(code).secret)
  })

  it('refuses a used code, also when two devices race for it', async () => {
    const code = control()
    const results = await Promise.allSettled([pairWith(code), pairWith(code)])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    await expect(pairWith(code)).rejects.toThrow(wrongCode)
  })

  it('refuses an expired code', async () => {
    const { code } = createCode({ scopes: ['read'], maxAccess: 'read' }, 'owner', Date.now() - 5 * 60_000 - 1)
    await expect(pairWith(code)).rejects.toThrow(wrongCode)
    expect(hasLiveCode()).toBe(false)
  })

  it('refuses a wrong secret, and burns the code after repeated guesses', async () => {
    const code = control()
    const guess = `akp_${split(code).id}.${'A'.repeat(43)}`
    for (let i = 0; i < 5; i++) await expect(pairWith(guess)).rejects.toThrow(wrongCode)
    await expect(pairWith(code)).rejects.toThrow(wrongCode)
  })

  it('needs the private key, and a key nobody registered before', async () => {
    const other = newKey()
    await expect(pairWith(control(), newKey(), (r) => { r.publicKey = other.publicKey })).rejects.toThrow(wrongCode)
    await expect(pairWith(control(), newKey(), (r) => { r.signature = 'AAAA' })).rejects.toThrow(wrongCode)
    const { welcome, key } = await pairWith(control())
    devices.revokeDevice(welcome.device.id)
    await expect(pairWith(control(), key)).rejects.toThrow(wrongCode)
  })

  it('strips characters that could disguise a name', async () => {
    const { welcome } = await pairWith(control(), newKey(), (r) => { r.name = ' Ev\u202eil\n\u0007 ' })
    expect(devices.liveDevice(welcome.device.id)?.name).toBe('Evil')
  })
})

describe('signing in', () => {
  it('refuses a signature from another connection or for another certificate', async () => {
    const { welcome, key } = await pairWith(control())
    const id = welcome.device.id
    const first = await connect()
    const recorded = signed(key, authText(await first.hello(), id))
    await first.call('device.authenticate', { deviceId: id, signature: recorded })

    const replay = await connect()
    await replay.hello()
    await expect(replay.call('device.authenticate', { deviceId: id, signature: recorded })).rejects.toThrow('Unknown or revoked')
    expect(await replay.closed).toBe(4401)

    const relayed = await connect()
    const binding = await relayed.hello()
    const signature = signed(key, authText({ ...binding, fingerprint: 'f'.repeat(64) }, id))
    await expect(relayed.call('device.authenticate', { deviceId: id, signature })).rejects.toThrow('Unknown or revoked')
  })

  it('answers each challenge once', async () => {
    const { welcome, key } = await pairWith(control())
    const connection = await connect()
    const binding = await connection.hello()
    const attempt = (signature: string) => connection.call('device.authenticate', { deviceId: welcome.device.id, signature })
    const [bad, good] = await Promise.allSettled([attempt('AAAA'), attempt(signed(key, authText(binding, welcome.device.id)))])
    expect([bad.status, good.status]).toEqual(['rejected', 'rejected'])
  })

  it('serves nothing before that, and drops oversized or silent strangers', async () => {
    const early = await connect()
    await expect(early.call('sessions.list')).rejects.toThrow('Authenticate first')
    await early.closed
    const large = await connect()
    large.ws.send('x'.repeat(200_000))
    await large.closed
  })

  it('is not offered over plain HTTP or to web pages', async () => {
    await expect(connect({ url: `ws://127.0.0.1:${plain.port}/device` })).rejects.toThrow('426')
    await expect(connect({ headers: { Origin: `https://127.0.0.1:${listener.port}` } })).rejects.toThrow('403')
  })

  it('limits connection and pairing attempts', async () => {
    limit.mockReturnValueOnce(false)
    await expect(connect()).rejects.toThrow('429')
    const code = control()
    limit.mockReturnValueOnce(true).mockReturnValueOnce(false)
    await expect(pairWith(code)).rejects.toMatchObject({ message: expect.stringContaining('Too many pairing attempts'), data: { status: 429 } })
    await expect(pairWith(code)).resolves.toBeDefined()
  })
})

describe('what a device may do', () => {
  it('holds control devices to their access and out of admin work', async () => {
    const { call, welcome } = await pairWith(control())
    await call('sessions.create', { projectPath: '/p', prompt: 'x' })
    expect(seen).toEqual({ ceiling: 'ask', caller: welcome.device.id })
    await expect(call('harnessUpdates.run', { harnessId: 'x' })).rejects.toEqual(status(403))
    await expect(call('runtime.call', { method: 'remote:createPairingCode', params: [] })).rejects.toEqual(status(403))
    for (const method of ['remote:createPairingCode', 'session:start', 'settings.update', 'constructor', '__proto__', 'internal:pluginStore.get']) {
      await expect(call(method, {})).rejects.toThrow('Method not found')
    }
  })

  it('keeps read-only devices from changing anything', async () => {
    const { call } = await pairWith(createCode({ scopes: ['read'], maxAccess: 'read' }, 'owner').code)
    expect(await call('sessions.list')).toHaveLength(1)
    await expect(call('sessions.create', {})).rejects.toEqual(status(403))
  })

  it('gives admin devices the runtime, without credentials', async () => {
    const update = vi.fn()
    setDeviceRuntimeHandlers(new Map<string, (...args: never[]) => unknown>([
      ['settings.get', () => ({ settings: { mcpServers: [{ env: { KEY: 'hunter2hunter2' } }] } })],
      ['settings.update', update as never],
      ['projects:list', () => ['p']],
      ['internal:pluginStore.get', () => 'secret'],
      [PEER_REQUEST_METHOD, () => 'invitation'],
      ['lab.crash', () => 'boom'],
      ['internal:plugins.invoke', () => 'plugin'],
    ]))
    const { call } = await pairWith(admin())
    expect(await call('runtime.call', { method: 'projects:list' })).toEqual(['p'])
    const settings = await call('runtime.call', { method: 'settings.get' })
    expect(JSON.stringify(settings)).not.toContain('hunter2')
    await expect(call('runtime.call', { method: 'settings.update', params: [{ patch: { mcpServers: [{ env: { KEY: '[redacted]' } }] } }] })).rejects.toEqual(status(400))
    expect(update).not.toHaveBeenCalled()
    for (const method of [PEER_REQUEST_METHOD, 'internal:pluginStore.get', 'internal:plugins.invoke', 'lab.crash', 'dev:runMigrations']) {
      await expect(call('runtime.call', { method })).rejects.toThrow('Method not found')
    }
    await call('sessions.create', {})
    expect(seen.ceiling).toBeNull()
  })

  it('keeps environments to admin devices, and creating them to the owner', async () => {
    const channels = Object.values(IPC_CHANNELS).filter((channel) => channel.startsWith('environments:') && channel !== IPC_CHANNELS.environmentsChanged)
    const reached = vi.fn(() => 'reached')
    const internal = ['internal:environmentService.create', 'internal:environmentService.connectionTarget', 'internal:environmentService.activity', 'internal:environmentService.used']
    setDeviceRuntimeHandlers(new Map([...channels, ...internal].map((method) => [method, reached])))
    const read = await pairWith(createCode({ scopes: ['read'], maxAccess: 'read' }, 'owner').code)
    const limited = await pairWith(control())
    for (const { call } of [read, limited]) {
      for (const method of channels) {
        await expect(call('runtime.call', { method, params: ['ak-0123456789ab'] })).rejects.toEqual(status(403))
        await expect(call(method, {})).rejects.toThrow('Method not found')
      }
    }
    expect(reached).not.toHaveBeenCalled()
    const { call } = await pairWith(admin())
    // Creating and connecting go through the desktop, which adds its own key and pin.
    const desktopOnly: string[] = [IPC_CHANNELS.environmentsCreate, IPC_CHANNELS.environmentsConnect]
    for (const method of [...desktopOnly, ...internal]) await expect(call('runtime.call', { method })).rejects.toThrow('Method not found')
    for (const method of channels.filter((channel) => !desktopOnly.includes(channel))) expect(await call('runtime.call', { method })).toBe('reached')
  })

  it('keeps automatic workflow runs from admin devices', async () => {
    const configure = vi.fn()
    setDeviceRuntimeHandlers(new Map<string, (...args: never[]) => unknown>([[IPC_CHANNELS.workflowsConfigure, configure], [IPC_CHANNELS.workflowsInspect, () => 'overview']]))
    const { call } = await pairWith(admin())
    expect(await call('runtime.call', { method: IPC_CHANNELS.workflowsInspect, params: ['/project'] })).toBe('overview')
    for (const params of [['/project', 'nightly', { hash: 'x' }], ['/project', 'nightly', null]]) {
      await expect(call('runtime.call', { method: IPC_CHANNELS.workflowsConfigure, params })).rejects.toThrow('Method not found')
    }
    expect(configure).not.toHaveBeenCalled()
  })

  it('lets only admin devices browse folders, and forwards ports for none', async () => {
    const browse = vi.fn(() => ({ ok: true, folders: [] }))
    setDeviceRuntimeHandlers(new Map<string, (...args: never[]) => unknown>([['projects:browse-folders', browse]]))
    const request = { method: 'projects:browse-folders', params: ['/', ''] }
    for (const code of [createCode({ scopes: ['read'], maxAccess: 'read' }, 'owner').code, control()]) {
      const { call } = await pairWith(code)
      await expect(call('runtime.call', request)).rejects.toEqual(status(403))
      await expect(call('projects:browse-folders', request.params)).rejects.toThrow('Method not found')
    }
    expect(browse).not.toHaveBeenCalled()
    const { call } = await pairWith(admin())
    expect(await call('runtime.call', request)).toEqual({ ok: true, folders: [] })
    expect(browse).toHaveBeenCalledWith('/', '')
    for (const method of ['forward.allow', 'forward.connect']) {
      await expect(call(method, { port: 3000 })).rejects.toThrow('Method not found')
      await expect(call('runtime.call', { method, params: [{ port: 3000 }] })).rejects.toThrow('Method not found')
    }
  })

  it('sends only the events a device may see', async () => {
    const listen = async (code: string) => {
      const connection = await pairWith(code)
      const topics: string[] = []
      connection.peer.onNotification('events.event', (event) => topics.push((event as { topic: string }).topic))
      await connection.call('events.subscribe', { topics: ['*'], sessions: ['mine'] })
      return { ...connection, topics }
    }
    const limited = await listen(control())
    const full = await listen(admin())
    emit('terminal.data', { id: 't', data: 'secret' })
    emit('mobile.push', { sessionId: 's', event: {} })
    emit('environments.changed', [])
    emit('plugin.event', { event: 'plugin.activated', payload: {} })
    emit('plugin.ui', { action: 'remove', pluginId: 'p', registrationId: 'r' })
    emit('session.event', { sessionId: 'other', agentLocalId: 'o', message: {} } as never)
    emit('session.event', { sessionId: 'mine', agentLocalId: 'm', message: {} } as never)
    emit('session.created', { sessionLocalId: 's' })
    await Promise.all([limited.call('sessions.list'), full.call('sessions.list')])
    expect(limited.topics).toEqual(['session.event', 'session.created'])
    expect(full.topics).toEqual(['terminal.data', 'environments.changed', 'plugin.event', 'plugin.ui', 'session.event', 'session.created'])
  })
})

it('adds what a phone reads aloud and shows while an agent works', async () => {
  const { welcome, key } = await pairWith(control())
  const { peer, call } = await signIn(welcome.device.id, key)
  const payloads: Array<Record<string, unknown>> = []
  peer.onNotification('events.event', (event) => { payloads.push((event as { payload: Record<string, unknown> }).payload) })
  await call('events.subscribe', { topics: ['session.event'] })
  const say = (content: object[], extra = {}) => emit('session.event', {
    sessionId: 's', agentLocalId: 'a', message: { type: 'assistant', ...extra, message: { role: 'assistant', content } },
  } as never)
  say([{ type: 'text', text: 'All done.' }])
  say([{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' } }])
  say([{ type: 'text', text: 'From a helper.' }], { parent_tool_use_id: 'p' })
  await call('sessions.list')
  expect(payloads[0]).toMatchObject({ speakable: ['All done.'] })
  expect(payloads[1]!.activityLabel).toEqual(expect.any(String))
  expect(payloads[2]).toMatchObject({ subagentProse: true })
  expect(payloads[2]).not.toHaveProperty('speakable')
})

describe('revoking', () => {
  it('closes live connections at once and refuses new ones', async () => {
    const { welcome, key, closed, call } = await pairWith(control())
    const second = await signIn(welcome.device.id, key)
    expect(devices.revokeDevice(welcome.device.id)).toBe(true)
    await expect(call('sessions.list')).rejects.toThrow()
    expect(await Promise.all([closed, second.closed])).toEqual([4403, 4403])
    await expect(signIn(welcome.device.id, key)).rejects.toThrow('Unknown or revoked')
    expect(devices.listDevices().some((d) => d.id === welcome.device.id)).toBe(false)
  })

  it('takes back the codes a revoked device made', async () => {
    const { welcome } = await pairWith(admin())
    const { code } = createCode({ scopes: ['read'], maxAccess: 'read' }, welcome.device.id)
    devices.revokeDevice(welcome.device.id)
    await expect(pairWith(code)).rejects.toThrow(wrongCode)
  })

  it('lets a device remove itself, and records who did what without secrets', async () => {
    const code = control()
    const { welcome, call, closed } = await pairWith(code)
    await call('device.unpair')
    expect(await closed).toBe(4403)
    const mine = listAudit(1000).filter((entry) => entry.deviceId === welcome.device.id)
    expect(mine.map((entry) => entry.action)).toEqual(['device.unpair', 'pair'])
    expect(mine[0]).toMatchObject({ deviceName: 'My phone', result: 'ok', tokenId: null })
    expect(JSON.stringify(listAudit(1000))).not.toContain(split(code).secret)
  })
})

it('pairs a desktop and reconnects through the restricted admin API over WSS', async () => {
  const { configureRemoteHost } = await import('./host')
  const { pairDesktop, dialNetwork } = await import('../runtime-network')
  const { RuntimeClient } = await import('@agentkeeper/runtime')
  const instanceId = '116d3963-13f4-42e3-b543-f5c71f6303da'
  configureRemoteHost({ instanceId, host: 'test', owner: 'alice', profile: 'default', plainHttpAllowed: false })
  const url = `https://127.0.0.1:${listener.port}`
  const link = `agentkeeper://pair?v=2&url=${url}&fp=${fingerprint}&tls=pinned&as=alice@test&scopes=read,control,admin&access=full&code=${admin()}`
  expect(parseDesktopLink(link.replace('https:', 'http:'))).toBeNull()
  expect(parseDesktopLink(link + '&access=full')).toBeNull()
  const credential = await pairDesktop(parseDesktopLink(link)!)
  expect(credential.instanceId).toBe(instanceId)
  setDeviceRuntimeHandlers(new Map([['projects:list', () => ['p']]]))
  const client = new RuntimeClient({
    client: { name: 'desktop', capabilities: [] }, topics: ['*'], onEvent() {}, onSnapshot() {},
    dial: () => dialNetwork(url, credential),
  })
  try {
    await client.start()
    expect(client.server?.instance?.instanceId).toBe(instanceId)
    expect(await client.call('projects:list')).toEqual(['p'])
    expect(await client.switchTo(await dialNetwork(url, credential))).toBe(true)
    expect(await client.call('projects:list')).toEqual(['p'])
    await expect(client.call(PEER_REQUEST_METHOD)).rejects.toThrow('Method not found')
    devices.revokeDevice(credential.deviceId)
    await expect(dialNetwork(url, credential)).rejects.toThrow()
  } finally { client.stop() }
})

describe('another computer', () => {
  const instanceId = '216d3963-13f4-42e3-b543-f5c71f6303da'
  const cleanup: Array<() => unknown> = []
  afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step() })
  const owner = () => createCode(devices.resolveGrant({ scopes: ['owner'], maxAccess: 'full' }), 'owner').code

  async function connectComputer() {
    const { EventLog, RuntimeClient, RuntimeServer } = await import('@agentkeeper/runtime')
    const { configureRemoteHost } = await import('./host')
    const { setOwnerServer } = await import('./device-server')
    const { pairDesktop, dialNetwork } = await import('../runtime-network')
    configureRemoteHost({ instanceId, host: 'test', owner: 'alice', profile: 'default', plainHttpAllowed: false })
    const called: string[] = []
    const callers: unknown[] = []
    const { callingDevice } = await import('./caller')
    const server = new RuntimeServer({
      token: 'unused', log: new EventLog({ capacity: 10 }), version: '1.2.3', snapshot: () => ({}),
      instance: { instanceId, owner: 'alice', host: 'test', profile: 'default', uid: 1, dataDir: '/data', socketPath: '' },
      methods: () => [PEER_REQUEST_METHOD, 'internal:plugins.list'],
      call: async (method, params, connection) => {
        called.push(method)
        callers.push(callingDevice()?.id)
        if (method === 'ask') return connection.request('client.browserTool', params)
        if (method === 'mint') return devices.resolveGrant({ scopes: [params[0]], maxAccess: 'full' })
        return method
      },
    })
    setOwnerServer((stream, guard) => server.serve(stream, guard))
    cleanup.push(() => setOwnerServer(null))
    const url = `https://127.0.0.1:${listener.port}`
    const link = parseDesktopLink(`agentkeeper://pair?v=2&url=${url}&fp=${fingerprint}&tls=pinned&as=alice@test&scopes=read,control,admin,owner&access=full&code=${owner()}`)!
    expect(isComputerLink(link)).toBe(true)
    const credential = await pairDesktop(link)
    const events: number[] = []
    const client = new RuntimeClient({
      client: { name: 'desktop', capabilities: ['browser'] }, topics: ['*'], onEvent: (event) => events.push(event.seq), onSnapshot() {},
      dial: () => dialNetwork(url, credential), backoff: { initialMs: 5, maxMs: 20 },
    })
    client.handle('client.browserTool', (params) => ({ tool: params }))
    await client.start()
    cleanup.push(() => client.stop())
    return { client, server, credential, url, called, callers, events }
  }

  it('gets what an SSH connection gets', async () => {
    const { client, server, credential, called, callers, events } = await connectComputer()
    expect(client.server?.instance).toMatchObject({ instanceId, dataDir: '/data' })
    expect(client.supports(PEER_REQUEST_METHOD)).toBe(true)
    for (const method of [PEER_REQUEST_METHOD, 'internal:plugins.list']) expect(await client.call(method)).toBe(method)
    expect(called).toEqual([PEER_REQUEST_METHOD, 'internal:plugins.list'])
    expect(new Set(callers)).toEqual(new Set([credential.deviceId]))
    expect(await client.call('ask', ['open'])).toEqual({ tool: ['open'] })
    expect(server.clientWith('browser')).not.toBeNull()
    server.publish({ seq: 1, at: 0, topic: 'x', payload: {} })
    await vi.waitFor(() => expect(events).toEqual([1]))
    expect(listAudit(20).filter((entry) => entry.deviceId === credential.deviceId).map((entry) => entry.action)).toContain(PEER_REQUEST_METHOD)
  })

  it('forwards ports, and stops at once when it is revoked', async () => {
    const { PortForwarder } = await import('@agentkeeper/runtime')
    const net = await import('node:net')
    const site = net.createServer((socket) => { socket.on('error', () => {}); socket.pipe(socket) })
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve))
    cleanup.push(() => site.close())
    const { port } = site.address() as { port: number }
    const { client, credential, url, called, server } = await connectComputer()
    const forwarder = new PortForwarder(client)
    forwarder.open(port)
    const stream = await forwarder.connect(port)
    const big = Buffer.alloc(1_500_000, 7)
    stream.write(big)
    let received = 0
    await new Promise<void>((resolve) => stream.on('data', (chunk: Buffer) => { received += chunk.length; if (received === big.length) resolve() }))
    expect(listAudit(20).map((entry) => entry.action)).toContain(`forward.allow ${port}`)

    const before = called.length
    const gone = new Promise<void>((resolve) => stream.once('close', () => resolve()))
    devices.revokeDevice(credential.deviceId)
    await gone
    expect(server.connections()).toHaveLength(0)
    await vi.waitFor(() => expect(client.state).toBe('failed'))
    await expect(client.call(PEER_REQUEST_METHOD)).rejects.toThrow()
    expect(called).toHaveLength(before)
    const { dialNetwork } = await import('../runtime-network')
    await expect(dialNetwork(url, credential)).rejects.toThrow()
  })

  it('turns on automatic workflow runs, and the activity log names it', async () => {
    const { client, credential } = await connectComputer()
    expect(await client.call(IPC_CHANNELS.workflowsConfigure, ['/p', 'id', null])).toBe(IPC_CHANNELS.workflowsConfigure)
    expect(listAudit(20).filter((entry) => entry.deviceId === credential.deviceId).map((entry) => entry.action)).toContain(IPC_CHANNELS.workflowsConfigure)
  })

  it('never reaches migrations or another lasting owner link', async () => {
    const { client, called } = await connectComputer()
    await expect(client.call(IPC_CHANNELS.devRunMigrations)).rejects.toEqual(status(403))
    expect(called).toEqual([])
    await expect(client.call('mint', ['owner'])).rejects.toEqual(status(403))
    await expect(client.request('runtime.lifetime', { keepRunning: false, pid: 1 })).rejects.toThrow('Method not found')
  })

  it('is closed to every other device, whatever it asks for', async () => {
    const { server } = await connectComputer()
    const before = server.connections().length
    const phone = await pairWith(admin())
    await expect(phone.call('runtime.call', { method: 'internal:plugins.list' })).rejects.toThrow('Method not found')
    const again = await connect()
    const binding = await again.hello()
    await again.call('device.authenticate', { deviceId: phone.welcome.device.id, signature: signed(phone.key, authText(binding, phone.welcome.device.id)), runtime: true })
    await expect(again.call(PEER_REQUEST_METHOD, [])).rejects.toThrow()
    expect(server.connections()).toHaveLength(before)
    for (const device of devices.listDevices().filter((entry) => !entry.scopes.includes('owner')).slice(0, 2)) {
      const { runAsDevice } = await import('./caller')
      expect(() => runAsDevice(device, () => devices.resolveGrant({ scopes: ['owner'], maxAccess: 'full' }))).toThrow()
      expect(() => runAsDevice(device, () => devices.resolveGrant({ scopes: ['admin', 'owner'], maxAccess: 'full' }))).toThrow()
    }
    expect(devices.resolveGrant({ scopes: ['admin'], maxAccess: 'full' }).scopes).toEqual(['read', 'control', 'admin'])
  })

  it('refuses a message that hides a second request', async () => {
    await connectComputer()
    const key = newKey()
    const { welcome } = await pairWith(owner(), key)
    const computer = await connect()
    const binding = await computer.hello()
    await computer.call('device.authenticate', { deviceId: welcome.device.id, signature: signed(key, authText(binding, welcome.device.id)), runtime: true })
    const closed = new Promise<void>((resolve) => computer.ws.once('close', () => resolve()))
    computer.ws.send('{"jsonrpc":"2.0","id":1,"method":"runtime.status"}\n{"jsonrpc":"2.0","id":2,"method":"runtime.status"}')
    await closed
  })
})
