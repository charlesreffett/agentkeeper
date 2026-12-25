import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EnvironmentConnectionTarget, EnvironmentInfo } from '../../shared/environments'
import { IPC_CHANNELS, type SavedRuntimeConnection } from '../../shared/ipc-contract'
import { internalMethod } from '../../shared/runtime-protocol'
import { userPartition } from '../browser-host'
import { RuntimeConnections, type HostCallbacks, type RuntimeHost } from '../runtime-connections'
import { setRuntimeTransport } from '../runtime-link'
import { connectEnvironment, createEnvironment, refreshEnvironments, retryRuntime, setRuntimeEnabled, syncEnvironments } from './connect'
import { environmentsDir, pinnedHostKey } from './ssh'

const data = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false } }))
vi.mock('../runtime/environment', async (original) => ({ ...await original<object>(), runtimePaths: () => ({ userData: data.dir }) }))

const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f'
const OTHER_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIP/+/fz7+vn49/b19PPy8fDv7u3s6+rp6Ofm5eTj4uHg'
const ID = 'ak-0123456789ab'
const OTHER_ID = 'ak-ba9876543210'
const SERVER = 'rt-aaaaaaaa'
const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

/** Connects at once, so what is under test is which hosts exist and whether they were stopped. */
class FakeHost {
  stopped = false
  readonly client = { state: 'connecting', server: null as unknown, call: vi.fn(async () => null), supports: () => true, updateClient: vi.fn(async () => {}), wake: vi.fn() }
  readonly retry = vi.fn()
  constructor(readonly runtimeId: string, readonly connection: SavedRuntimeConnection | null, readonly callbacks: HostCallbacks) {}
  async start() {
    this.client.server = { version: '1', pid: 1, protocol: 1, instance: { owner: 'dev', host: this.runtimeId, profile: 'default', dataDir: '/data' } }
    this.client.state = 'connected'
  }
  drop() {
    this.client.state = 'reconnecting'
    this.callbacks.onStatus({ state: 'reconnecting' })
  }
  async stop() { this.stopped = true }
}

let hosts: FakeHost[]
let store: SavedRuntimeConnection[]
let runtimes: RuntimeConnections
let targets: Record<string, EnvironmentConnectionTarget>
let calls: Array<{ runtimeId: string; method: string; params: unknown[] }>
let listed: EnvironmentInfo[]

const target = (id: string, port = 2200, hostKey = KEY): EnvironmentConnectionTarget =>
  ({ id, name: `box ${id.slice(-2)}`, ssh: { host: '127.0.0.1', user: 'dev', port, hostKey, identity: 'agentkeeper' }, remoteCommand: '~/x/agentkeeperd' })
const environment = (id: string, patch: Partial<EnvironmentInfo> = {}): EnvironmentInfo => ({
  id, name: 'box', projectPath: '/p', recipeId: 'r', state: 'ready', operation: null, createdAt: 0, updatedAt: 0, destination: null,
  runtimeVersion: null, lastCheck: null, error: null, outputTail: '', canSuspend: true, idleSuspendMinutes: null, orphan: false, ...patch,
})

/** Stands in for the runtimes that manage environments; connecting replaces a runtime's transport, so this comes after. */
function manage(runtimeId: string) {
  setRuntimeTransport(runtimeId, {
    async call(method, params) {
      calls.push({ runtimeId, method, params })
      if (method === IPC_CHANNELS.environmentsList) return listed
      if (method === internalMethod('environmentService', 'create')) return environment(ID)
      const found = targets[params[0] as string]
      if (method !== internalMethod('environmentService', 'connectionTarget') || !found) throw new Error('not ready')
      return found
    },
  })
}

beforeEach(async () => {
  data.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-connect-'))
  hosts = []
  calls = []
  listed = []
  targets = { [ID]: target(ID) }
  store = [{ id: SERVER, target: 'server', enabled: true }]
  runtimes = new RuntimeConnections({
    createHost: (runtimeId, connection, callbacks) => {
      const host = new FakeHost(runtimeId, connection, callbacks)
      hosts.push(host)
      return host as unknown as RuntimeHost
    },
    saved: { get: () => store, set: (next) => { store = next } },
    localLabel: () => 'This computer',
    text: { duplicate: (label) => `same as ${label}`, invalidTarget: () => 'invalid', unsupported: () => 'older' },
    appVersion: '1',
    onEvent: () => {}, onConnected: () => {}, onStatus: () => {}, onChanged: () => {}, onClosed: () => {}, onRemoved: () => {},
  })
  await runtimes.startLocal()
  runtimes.startSaved()
  await settle()
  manage('local')
  manage(SERVER)
})
afterEach(() => { fs.rmSync(data.dir, { recursive: true, force: true }) })

async function connect(ref = `local~${ID}`) {
  const info = await connectEnvironment(runtimes, ref)
  await settle()
  return info
}

describe('connecting to an environment', () => {
  it('adds a saved connection beside the others, with its host key pinned here', async () => {
    const { id } = await connect()
    expect(runtimes.connectedIds()).toEqual(['local', SERVER, id])
    expect(hosts.every((host) => !host.stopped)).toBe(true)
    expect(store).toEqual([
      { id: SERVER, target: 'server', enabled: true },
      { id, name: 'box ab', target: 'ssh://dev@127.0.0.1:2200', remoteCommand: '~/x/agentkeeperd', enabled: true, environment: { id: ID, identity: 'agentkeeper', managedBy: 'local' } },
    ])
    expect(pinnedHostKey(environmentsDir(data.dir), ID)).toBe(KEY)
  })

  it('asks the runtime that manages it', async () => {
    const { connection } = await connect(`${SERVER}~${ID}`)
    expect(calls.map((call) => [call.runtimeId, call.params])).toEqual([[SERVER, [ID]]])
    expect(connection?.environment?.managedBy).toBe(SERVER)
  })

  it('creates on the runtime that has the project', async () => {
    const created = await createEnvironment({ projectPath: `${SERVER}~/p`, recipeId: 'r' })
    expect(created).toMatchObject({ id: `${SERVER}~${ID}`, projectPath: `${SERVER}~/p` })
    expect(calls[0]).toMatchObject({ runtimeId: SERVER, params: [{ projectPath: '/p', recipeId: 'r' }, [expect.stringMatching(/^ssh-ed25519 /)]] })
  })

  it('refuses a different host key and an answer about another environment', async () => {
    const { id } = await connect()
    await runtimes.remove(id)
    targets[ID] = target(ID, 2200, OTHER_KEY)
    await expect(connect()).rejects.toThrow()
    targets[ID] = target(OTHER_ID)
    await expect(connect()).rejects.toThrow(OTHER_ID)
    expect(pinnedHostKey(environmentsDir(data.dir), ID)).toBe(KEY)
    expect(pinnedHostKey(environmentsDir(data.dir), OTHER_ID)).toBeNull()
    expect(store).toHaveLength(1)
  })

  it('keeps the pin when the connection is edited', async () => {
    const { id } = await connect()
    await runtimes.update(id, { target: 'elsewhere', name: 'mine' })
    expect(store[1]).toMatchObject({ name: 'mine', target: 'ssh://dev@127.0.0.1:2200', environment: { id: ID } })
    expect(hosts.at(-1)!.stopped).toBe(false)
  })

  it('never shares a browser profile between environments that had the same address', async () => {
    const first = await connect()
    targets[OTHER_ID] = target(OTHER_ID, 2200, OTHER_KEY)
    const second = await connect(`local~${OTHER_ID}`)
    expect(second.id).not.toBe(first.id)
    expect(userPartition(`${second.id}~/p`, second.id)).not.toBe(userPartition(`${first.id}~/p`, first.id))
    await runtimes.remove(second.id)
    await runtimes.remove(first.id)
    // The next owner of the address, with the first one's connection gone.
    expect((await connect(`local~${OTHER_ID}`)).id).toBe(second.id)
  })
})

describe('an environment that goes away', () => {
  it.each([{ operation: 'suspend' }, { state: 'suspended' }, { operation: 'destroy' }] as const)('closes the connection for good on %o', async (patch) => {
    const { id } = await connect()
    const host = hosts.at(-1)!
    syncEnvironments(runtimes, 'local', [environment(ID, patch)])
    host.drop()
    await settle()
    expect(host.stopped).toBe(true)
    expect(runtimes.stateOf(id)).toBe('disabled')
    expect(store[1]).toMatchObject({ id, enabled: false })
    expect(hosts.filter((other) => other.runtimeId === id)).toHaveLength(1)
    expect(runtimes.connectedIds()).toEqual(['local', SERVER])
  })

  it('comes back after resume with its id and name, at its new address', async () => {
    const { id } = await connect()
    await runtimes.update(id, { target: '', name: 'mine' })
    syncEnvironments(runtimes, 'local', [environment(ID, { state: 'suspended' })])
    await settle()
    targets[ID] = target(ID, 2299)
    expect((await connect()).id).toBe(id)
    expect(runtimes.stateOf(id)).toBe('connected')
    expect(store[1]).toMatchObject({ id, name: 'mine', enabled: true, target: 'ssh://dev@127.0.0.1:2299' })
    expect(hosts.at(-1)!.connection?.target).toBe('ssh://dev@127.0.0.1:2299')
  })

  it('looks up the current address when it is retried', async () => {
    const { id } = await connect()
    targets[ID] = target(ID, 2299)
    await retryRuntime(runtimes, id)
    await settle()
    expect(runtimes.stateOf(id)).toBe('connected')
    expect(store[1]).toMatchObject({ id, target: 'ssh://dev@127.0.0.1:2299' })
  })

  it('stays off when it is turned on while suspended', async () => {
    const { id } = await connect()
    await setRuntimeEnabled(runtimes, id, false)
    delete targets[ID]
    await expect(setRuntimeEnabled(runtimes, id, true)).rejects.toThrow('not ready')
    expect(runtimes.stateOf(id)).toBe('disabled')
  })

  it('removes the saved connection once destroyed, and only that one', async () => {
    const { id } = await connect()
    targets[OTHER_ID] = target(OTHER_ID, 2201)
    const other = await connect(`local~${OTHER_ID}`)
    syncEnvironments(runtimes, 'local', [environment(ID, { state: 'destroyed' }), environment(OTHER_ID)])
    await settle()
    expect(store.map((connection) => connection.id)).toEqual([SERVER, other.id])
    expect(hosts.find((host) => host.runtimeId === id)!.stopped).toBe(true)
    expect(runtimes.connectedIds()).toEqual(['local', SERVER, other.id])
  })

  it('ignores the same id reported by a runtime that does not manage it', async () => {
    const { id } = await connect()
    syncEnvironments(runtimes, SERVER, [environment(ID, { state: 'destroyed' })])
    await settle()
    expect(runtimes.stateOf(id)).toBe('connected')
  })

  it('turns off, but keeps, a connection whose record is missing', async () => {
    const { id } = await connect()
    syncEnvironments(runtimes, 'local', [])
    await settle()
    expect(store[1]).toMatchObject({ id, enabled: false })
  })

  it('catches up when the managing runtime connects', async () => {
    await refreshEnvironments(runtimes, 'local')
    expect(calls).toEqual([])
    await connect()
    listed = [environment(ID, { state: 'destroyed' })]
    await refreshEnvironments(runtimes, 'local')
    await settle()
    expect(store).toHaveLength(1)
  })
})
