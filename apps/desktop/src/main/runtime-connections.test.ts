import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SavedRuntimeConnection } from '../shared/ipc-contract'
import type { RuntimeStatus } from '../shared/runtime-protocol'
import { RuntimeConnections, type HostCallbacks, type RuntimeHost } from './runtime-connections'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false } }))

class FakeHost {
  stopped = false
  startCalls = 0
  error: string | null = null
  private waiting: Array<{ resolve: () => void; reject: (error: Error) => void }> = []
  readonly client = {
    state: 'connecting' as 'connecting' | 'connected' | 'reconnecting' | 'failed',
    server: null as unknown,
    call: vi.fn(async () => null),
    updateClient: vi.fn(async () => {}),
    reconnectNow: vi.fn(),
  }

  constructor(readonly runtimeId: string, readonly callbacks: HostCallbacks) {}

  /** Like SshRuntime: resolves early while the server is unreachable. */
  giveUpWaiting(error: string): void {
    this.error = error
    this.client.state = 'reconnecting'
    this.settle()
  }

  connect(instance = this.runtimeId, pid = 1): void {
    this.client.server = { version: '1', pid, protocol: 1, instance: { owner: 'me', host: instance, profile: 'default', dataDir: '/data' } }
    this.client.state = 'connected'
    this.settle()
  }

  drop(): void {
    this.client.state = 'reconnecting'
    this.callbacks.onStatus({ state: 'reconnecting' })
  }

  async start(): Promise<void> {
    this.startCalls++
    if (this.client.state === 'connected') return
    await new Promise<void>((resolve, reject) => this.waiting.push({ resolve, reject }))
  }

  fail(message: string): void {
    for (const { reject } of this.waiting.splice(0)) reject(new Error(message))
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.client.state = 'failed'
  }

  private settle(): void {
    for (const { resolve } of this.waiting.splice(0)) resolve()
  }
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
const saved = (id: string, target: string, enabled = true): SavedRuntimeConnection => ({ id, target, enabled })

function setup(connections: SavedRuntimeConnection[] = []) {
  const hosts = new Map<string, FakeHost>()
  const statuses: RuntimeStatus[] = []
  const events: string[] = []
  const store = { value: connections }
  const removed: string[] = []
  const closed: string[] = []
  const runtimes = new RuntimeConnections({
    createHost: (runtimeId, _connection, callbacks) => {
      const host = new FakeHost(runtimeId, callbacks)
      hosts.set(runtimeId, host)
      return host as unknown as RuntimeHost
    },
    saved: { get: () => store.value, set: (next) => { store.value = next } },
    localLabel: () => 'This computer',
    text: { duplicate: (label) => `same as ${label}`, invalidTarget: () => 'invalid' },
    onEvent: (event, runtimeId) => events.push(`${runtimeId}:${event.seq}`),
    onConnected: () => {},
    onStatus: (status) => statuses.push(status),
    onChanged: () => {},
    onClosed: (runtimeId) => { closed.push(runtimeId) },
    onRemoved: (runtimeId) => removed.push(runtimeId),
  })
  return { runtimes, hosts, statuses, events, store, removed, closed }
}

async function started(connections: SavedRuntimeConnection[]) {
  const env = setup(connections)
  const local = env.runtimes.startLocal()
  env.runtimes.startSaved()
  for (const host of env.hosts.values()) host.connect()
  await local
  await settle()
  return env
}

const A = 'rt-aaaaaaaa'
const B = 'rt-bbbbbbbb'

afterEach(() => vi.restoreAllMocks())

describe('RuntimeConnections', () => {
  it('runs the local runtime and every enabled server at once', async () => {
    const { runtimes, hosts } = await started([saved(A, 'a'), saved(B, 'b'), saved('rt-cccccccc', 'c', false)])
    expect(runtimes.connectedIds()).toEqual(['local', A, B])
    expect(runtimes.stateOf('rt-cccccccc')).toBe('disabled')
    expect(hosts.has('rt-cccccccc')).toBe(false)
  })

  it('does not touch the others when one is added, dropped, turned off or removed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { runtimes, hosts, removed, closed, store } = await started([saved(A, 'a')])
    const local = hosts.get('local')!
    const added = runtimes.add({ target: 'b' })
    hosts.get(added.id)!.connect()
    await settle()
    hosts.get(A)!.drop()
    expect(runtimes.stateOf(A)).toBe('reconnecting')
    expect(runtimes.connectedIds()).toEqual(['local', added.id])
    expect(closed).toEqual([])

    await runtimes.setEnabled(added.id, false)
    expect(hosts.get(added.id)!.stopped).toBe(true)
    await runtimes.remove(added.id)
    expect(closed).toEqual([added.id])
    expect(removed).toEqual([added.id])
    expect(store.value.map((connection) => connection.id)).toEqual([A])
    expect(local.stopped).toBe(false)
    expect(local.startCalls).toBe(1)
    expect(runtimes.connectedIds()).toEqual(['local'])
  })

  it('labels events with their runtime, so equal sequence numbers do not mix', async () => {
    const { hosts, events, runtimes } = await started([saved(A, 'a')])
    const event = { seq: 7, at: 0, topic: 'session.created', payload: {} }
    hosts.get('local')!.callbacks.onEvent(event)
    hosts.get(A)!.callbacks.onEvent(event)
    expect(events).toEqual(['local:7', `${A}:7`])
    await runtimes.setEnabled(A, false)
    hosts.get(A)!.callbacks.onEvent(event)
    expect(events).toHaveLength(2)
  })

  it('starts without waiting for a server that is down and connects when it comes up', async () => {
    const { runtimes, hosts, statuses } = setup([saved(A, 'a')])
    const local = runtimes.startLocal()
    hosts.get('local')!.connect()
    await local
    runtimes.startSaved()
    hosts.get(A)!.giveUpWaiting('refused')
    await settle()
    expect(runtimes.list().find((runtime) => runtime.id === A)).toMatchObject({ state: 'reconnecting', error: 'refused' })
    hosts.get(A)!.connect()
    await settle()
    expect(runtimes.stateOf(A)).toBe('connected')
    expect(statuses.at(-1)).toEqual({ runtimeId: A, state: 'connected' })
  })

  it('asks for a resync of only the runtime that lost events, once it is usable', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { hosts, statuses } = await started([saved(A, 'a'), saved(B, 'b')])
    statuses.length = 0
    const host = hosts.get(A)!
    host.drop()
    host.callbacks.onSnapshot({} as never, 9, false)
    expect(statuses.some((status) => status.state === 'resynced')).toBe(false)
    host.client.state = 'connected'
    host.callbacks.onStatus({ state: 'connected' })
    expect(statuses).toEqual([{ runtimeId: A, state: 'reconnecting' }, { runtimeId: A, state: 'resynced' }])
  })

  it('refuses a second connection to the same runtime', async () => {
    const { runtimes, hosts } = await started([saved(A, 'a')])
    expect(() => runtimes.add({ target: 'a' })).toThrow('same as')
    const alias = runtimes.add({ target: 'alias-of-a' })
    hosts.get(alias.id)!.connect(A)
    await settle()
    expect(runtimes.list().find((runtime) => runtime.id === alias.id)).toMatchObject({ state: 'failed', error: expect.stringContaining('same as') })
    expect(runtimes.stateOf(A)).toBe('connected')
  })

  it('keeps the runtime id when a connection is renamed or edited, and reconnects only if it moved', async () => {
    const { runtimes, hosts, closed } = await started([saved(A, 'a')])
    const before = hosts.get(A)
    await runtimes.update(A, { target: 'a', name: 'Build box' })
    expect(hosts.get(A)).toBe(before)
    expect(closed).toEqual([])
    expect(runtimes.labelOf(A)).toBe('Build box')
    await runtimes.update(A, { target: 'a2' })
    expect(hosts.get(A)).not.toBe(before)
    expect(before!.stopped).toBe(true)
    expect(closed).toEqual([A])
  })

  it('rejects when the local runtime cannot start, and reports a server that fails as failed', async () => {
    const { runtimes, hosts } = setup([saved(A, 'a')])
    const local = runtimes.startLocal()
    hosts.get('local')!.fail('no database')
    await expect(local).rejects.toThrow('no database')
    runtimes.startSaved()
    hosts.get(A)!.fail('bad host key')
    await settle()
    expect(runtimes.list().find((runtime) => runtime.id === A)).toMatchObject({ state: 'failed', error: 'bad host key' })
  })
})
