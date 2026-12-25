import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS, type RuntimeInfoState } from '../shared/ipc-contract'
import { RUNTIME_CHANNEL_KEYS } from '../shared/runtime-protocol'

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-router-'))
vi.mock('./runtime/environment', () => ({ runtimePaths: () => ({ userData }) }))

import { flushRuntimeCaches, forgetRuntimeCache, lastKnown } from './runtime-cache'
import { setRuntimeTransport } from './runtime-link'
import { qualifyEvent, resolveRuntimeCall, routeRuntimeCall, setRuntimeDirectory } from './runtime-router'
import { RUNTIME_ROUTES } from './runtime-routes'
import type { RuntimeEvent } from './runtime/events'

const A = 'rt-aaaaaaaa'
const B = 'rt-bbbbbbbb'
const states = new Map<string, RuntimeInfoState>()
const calls: Array<{ runtimeId: string; method: string; params: unknown[] }> = []
let answer: (runtimeId: string, method: string) => unknown

beforeEach(() => {
  calls.length = 0
  answer = () => null
  states.clear()
  for (const id of ['local', A, B]) {
    states.set(id, 'connected')
    forgetRuntimeCache(id)
    setRuntimeTransport(id, {
      call: async (method, params) => {
        calls.push({ runtimeId: id, method, params })
        return answer(id, method)
      },
    })
  }
  setRuntimeDirectory({
    stateOf: (id) => states.get(id) ?? null,
    labelOf: (id) => `label of ${id}`,
    connectedIds: () => [...states].filter(([, state]) => state === 'connected').map(([id]) => id),
  })
})

afterAll(() => fs.rmSync(userData, { recursive: true, force: true }))

describe('runtime routing', () => {
  it('has a route for every runtime channel', () => {
    expect(RUNTIME_CHANNEL_KEYS.filter((key) => !RUNTIME_ROUTES[key])).toEqual([])
  })

  it('sends the same raw session id to the runtime its ref names', async () => {
    answer = (runtimeId) => ({ localId: 'same', projectPath: '/repo', title: runtimeId })
    const [local, server] = await Promise.all([
      routeRuntimeCall('sessionsGetByLocalId', ['local~same']),
      routeRuntimeCall('sessionsGetByLocalId', [`${A}~same`]),
    ])
    expect(calls).toEqual([
      { runtimeId: 'local', method: IPC_CHANNELS.sessionsGetByLocalId, params: ['same'] },
      { runtimeId: A, method: IPC_CHANNELS.sessionsGetByLocalId, params: ['same'] },
    ])
    expect(local).toMatchObject({ localId: 'local~same', projectPath: 'local~/repo', title: 'local' })
    expect(server).toMatchObject({ localId: `${A}~same`, projectPath: `${A}~/repo`, title: A })
  })

  it('turns a scope without a project into null for the runtime it names', () => {
    expect(resolveRuntimeCall('sessionsListPersisted', [`${B}~`])).toEqual({ runtimeId: B, args: [null] })
    expect(resolveRuntimeCall('sessionsListPersisted', [`${B}~/repo`])).toEqual({ runtimeId: B, args: ['/repo'] })
  })

  it('rejects raw ids, calls that name no runtime, and calls that name two', async () => {
    await expect(routeRuntimeCall('sessionsGetByLocalId', ['same'])).rejects.toThrow('Not a runtime ref')
    await expect(routeRuntimeCall('projectsList', [])).rejects.toThrow('needs a runtime id')
    await expect(routeRuntimeCall('sessionStart', [{ localId: `${A}~x`, projectPath: `${B}~/repo`, initialPrompt: 'hi' }]))
      .rejects.toThrow('names two runtimes')
    expect(calls).toEqual([])
  })

  it('refuses unknown runtimes', async () => {
    await expect(routeRuntimeCall('projectsList', ['rt-gone0000'])).rejects.toThrow()
    expect(calls).toEqual([])
  })
})

describe('a server that is not connected', () => {
  const projects = [{ path: '/repo', name: 'repo', remotes: [], lastOpenedAt: 1 }]

  it('answers lists from what it last sent, and only its own', async () => {
    answer = (runtimeId) => (runtimeId === A ? projects : [])
    await routeRuntimeCall('projectsList', [A])
    states.set(A, 'reconnecting')
    states.set(B, 'reconnecting')
    calls.length = 0
    expect(await routeRuntimeCall('projectsList', [A])).toMatchObject([{ path: `${A}~/repo` }])
    await expect(routeRuntimeCall('projectsList', [B])).rejects.toThrow(`label of ${B}`)
    expect(calls).toEqual([])
  })

  it('refuses everything else without calling any runtime', async () => {
    states.set(A, 'reconnecting')
    await expect(routeRuntimeCall('sessionInput', [`${A}~s`, 'hello'])).rejects.toThrow(`label of ${A}`)
    expect(calls).toEqual([])
    await routeRuntimeCall('sessionInput', [`${B}~s`, 'hello'])
    expect(calls).toMatchObject([{ runtimeId: B, params: ['s', 'hello'] }])
  })

  it('keeps the lists on disk for the next start, without prefixes', async () => {
    answer = () => projects
    await routeRuntimeCall('projectsList', [A])
    flushRuntimeCaches()
    const file = path.join(userData, 'runtime-cache', `${A}.json`)
    expect(fs.readFileSync(file, 'utf8')).not.toContain(A)
    expect(lastKnown(A, 'projectsList', [])).toEqual({ result: projects })
    forgetRuntimeCache(A)
    expect(fs.existsSync(file)).toBe(false)
  })

  it('never keeps lists of the local runtime', async () => {
    answer = () => projects
    await routeRuntimeCall('projectsList', ['local'])
    expect(lastKnown('local', 'projectsList', [])).toBeNull()
  })
})

describe('events', () => {
  it('carry the runtime they came from', () => {
    const event = { seq: 4, at: 0, topic: 'approvals.changed', payload: { sessionLocalId: 'same' } } as unknown as RuntimeEvent
    expect(qualifyEvent(event, A).payload).toMatchObject({ sessionLocalId: `${A}~same` })
    expect(qualifyEvent(event, 'local').payload).toMatchObject({ sessionLocalId: 'local~same' })
    expect(event.payload).toMatchObject({ sessionLocalId: 'same' })
  })
})
