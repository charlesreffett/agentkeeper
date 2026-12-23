import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Agent, Approval, Session } from '../../shared/ipc-contract'

const dir = vi.hoisted(() => `${process.env.TMPDIR ?? '/tmp'}/ak-service-${process.pid}`)
const agent = vi.hoisted(() => ({
  startSession: vi.fn(async (_params: unknown) => 'started'),
  sendInput: vi.fn(async () => {}),
  steerInput: vi.fn(async () => {}),
  interruptSession: vi.fn(async () => true),
  removeQueued: vi.fn(async () => { throw new Error('already delivered') }),
  updateQueued: vi.fn(async () => {}),
  sendQueuedNow: vi.fn(async () => {}),
  running: new Set<string>(),
}))
const broker = vi.hoisted(() => ({ pending: [] as unknown[], decide: vi.fn() }))
const transcript = vi.hoisted(() => ({ events: [] as unknown[] }))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('../runtime/environment', () => ({ runtimePaths: () => ({ userData: dir, temp: dir }), runtimeInfo: () => ({ version: '1.0.0', packaged: false }) }))
vi.mock('../agent', () => ({
  ...agent,
  getActiveSessionsBySessionLocalId: (id: string) => (agent.running.has(id) ? [{}] : []),
  listActiveSessions: () => [],
  listQueued: () => [],
  listUsageLimitHolds: () => [],
  setUsageLimitAutoContinue: () => null,
}))
vi.mock('../approvals', () => ({
  approvalBroker: {
    listPending: (f: { sessionLocalId?: string } = {}) => (broker.pending as Approval[]).filter((a) => !f.sessionLocalId || a.sessionLocalId === f.sessionLocalId),
    decide: broker.decide,
  },
}))
vi.mock('../orchestrator', () => ({ startAgency: vi.fn(async () => ({ instanceId: 'agency-1' })), generateAndPersistSessionTitle: vi.fn(async () => {}) }))
vi.mock('../harness/index', () => {
  const adapters: Record<string, unknown> = {
    'claude-code': { id: 'claude-code', name: 'Claude Code', probeAvailability: async () => ({ available: true }) },
    missing: { id: 'missing', name: 'Missing', probeAvailability: async () => ({ available: false, reason: 'not installed' }) },
  }
  return { harnessRegistry: { get: (id: string) => adapters[id], list: () => Object.values(adapters) }, getHarness: () => adapters['claude-code'] }
})
vi.mock('../harness-updates', () => ({ getHarnessUpdatesState: () => ({ harnesses: [] }), checkHarnessUpdates: vi.fn(), updateHarness: vi.fn() }))
vi.mock('../usage/limits', () => ({ getUsageLimits: vi.fn(async (mode: string) => mode) }))
vi.mock('../usage/summary', () => ({ getUsageSummary: () => ({ series: [1], totals: { tokens: 3 } }) }))
vi.mock('../worktrees', () => ({ createWorktree: vi.fn(async () => ({ path: '/repo--worktrees/x' })) }))
vi.mock('../models', () => ({}))
vi.mock('../capabilities', () => ({}))
vi.mock('../permission-modes', () => ({}))
vi.mock('../invocables', () => ({}))
vi.mock('../commands', () => ({}))
vi.mock('../agencies', () => ({}))
vi.mock('../roles', () => ({ listRoles: async () => [{ id: 'dev', name: 'Developer', systemPrompt: 'Be careful' }] }))
vi.mock('../plan-orchestration', () => ({}))
vi.mock('../sessions', () => ({ readSession: vi.fn() }))
vi.mock('../turn-snapshots', () => ({ pruneSessionTurnRefs: vi.fn(async () => {}) }))
vi.mock('../../shared/transcript-history', () => ({ readAgentEvents: async () => transcript.events, composeHistory: vi.fn() }))

import { getRawSqlite, initDb } from '../db/index'
import * as registry from '../session-registry'
import { settingsStore } from '../settings'
import { recentProjectsStore } from '../store'
import * as service from './service'

const session = (localId: string, extra: Partial<Session> = {}): Session => ({
  localId, projectPath: '/repo', worktreePath: null, branch: null, model: null, effort: null, permissionMode: null, harnessId: 'claude-code',
  initialPrompt: 'hi', agencyName: null, agencyId: null, agencyScope: null, startedAt: 1, lastActivityAt: 1, lastUserMessageAt: null, status: 'idle',
  workItem: null, title: null, planState: null, ...extra,
})
const agentRow = (localId: string, sessionLocalId: string, extra: Partial<Agent> = {}) => ({
  localId, sessionLocalId, sdkSessionId: `sdk-${localId}`, isEntryPoint: true, status: 'idle', startedAt: 1, lastActivityAt: 1, ...extra,
} as Agent)

beforeAll(async () => {
  fs.mkdirSync(dir, { recursive: true })
  await initDb(dir, 'test')
  recentProjectsStore.add({ path: '/repo', name: 'repo', remotes: [], lastOpenedAt: 1 })
  registry.registerSession(session('s1'))
  registry.registerAgent(agentRow('a1', 's1'))
  registry.registerAgent(agentRow('a2', 's1', { isEntryPoint: false }))
})
afterAll(() => { getRawSqlite().close(); fs.rmSync(dir, { recursive: true, force: true }) })
beforeEach(() => { vi.clearAllMocks(); broker.pending = []; agent.running.clear() })

const status = (code: number) => expect.objectContaining({ status: code })

describe('sessions', () => {
  it('finds a session by session, agent, or SDK id', () => {
    for (const id of ['s1', 'a1', 'a2', 'sdk-a1']) expect(service.findSession(id)?.localId).toBe('s1')
    expect(service.findSession('nope')).toBeNull()
    expect(() => service.getSessionDetail('nope')).toThrow(status(404))
  })

  it('lists sessions with pending approval counts', () => {
    broker.pending = [{ id: 'p1', sessionLocalId: 's1' }, { id: 'p2', sessionLocalId: 's1' }]
    expect(service.listSessions()).toEqual([expect.objectContaining({ localId: 's1', pendingApprovals: 2, usageLimitHolds: [] })])
    expect(service.getSessionStatus('a1')).toMatchObject({ sessionId: 's1', running: false, pendingApprovals: [{ id: 'p1' }, { id: 'p2' }] })
  })

  it('pages transcripts backwards from the newest entry', async () => {
    transcript.events = Array.from({ length: 30 }, (_, i) => ({
      uuid: `u${i}`, kind: 'user', role: 'user', content: [{ type: 'text', text: `m${i}` }],
    }))
    const newest = await service.readTranscriptPage('s1')
    expect(newest.map((e) => e.uuid)).toEqual(Array.from({ length: 25 }, (_, i) => `u${i + 5}`))
    expect((await service.readTranscriptPage('s1', { before: 'u5', limit: 3 })).map((e) => e.uuid)).toEqual(['u2', 'u3', 'u4'])
    await expect(service.readTranscriptPage('nope')).rejects.toEqual(status(404))
  })

  it('validates and starts sessions', async () => {
    await expect(service.createSession({ projectPath: '', prompt: 'x' })).rejects.toEqual(status(400))
    await expect(service.createSession({ projectPath: '/repo', prompt: '  ' })).rejects.toEqual(status(400))
    await expect(service.createSession({ projectPath: '/repo', prompt: 'x', harnessId: 'nope' })).rejects.toEqual(status(400))
    await expect(service.createSession({ projectPath: '/repo', prompt: 'x', harnessId: 'missing' })).rejects.toThrow('not installed')
    expect(await service.createSession({ projectPath: '/repo', prompt: ' go ', roleId: 'dev', useWorktree: true, branch: 'x' })).toEqual({ sessionId: 'started' })
    expect(agent.startSession.mock.calls[0]![0]).toEqual({
      projectPath: '/repo', worktreePath: '/repo--worktrees/x', systemPromptAppend: 'Be careful', initialPrompt: 'go', roleName: 'Developer', roleId: 'dev',
    })
    expect(await service.createSession({ projectPath: '/repo', prompt: 'x', agencyKey: 'project:team' })).toEqual({ sessionId: 'agency-1' })
  })

  it('delivers input to the entry agent', async () => {
    await service.sendSessionInput('a2', { text: 'hello' })
    expect(agent.sendInput).toHaveBeenCalledWith('a1', 'hello', [])
    await service.sendSessionInput('s1', { text: 'now', delivery: 'steer' })
    expect(agent.steerInput).toHaveBeenCalledWith('a1', 'now', [])
    await expect(service.sendSessionInput('s1', { text: '' })).rejects.toEqual(status(400))
    await expect(service.sendSessionInput('s1', { text: 'x', delivery: 'later' })).rejects.toEqual(status(400))
    await expect(service.sendSessionInput('nope', { text: 'x' })).rejects.toEqual(status(404))
  })

  it('deletes only stopped sessions', async () => {
    registry.registerSession(session('s2'))
    agent.running.add('s2')
    await expect(service.deleteSession('s2')).rejects.toEqual(status(409))
    agent.running.clear()
    await service.deleteSession('s2')
    expect(service.findSession('s2')).toBeNull()
  })

  it('reports queue races as conflicts', async () => {
    await expect(service.removeQueuedMessage('q')).rejects.toEqual(status(409))
    expect(() => service.updateQueuedMessage('q', 3)).toThrow(status(400))
    expect(() => service.setAutoContinue('a1', true)).toThrow(status(409))
  })
})

it('decides approvals once and reports who decided', () => {
  broker.decide.mockReturnValueOnce({ id: 'p1', status: 'allowed' }).mockReturnValueOnce(null).mockImplementationOnce(() => { throw new Error('unknown option') })
  expect(service.decideApproval('p1', { optionId: 'allow', message: ' ok ' }, 'mcp')).toMatchObject({ status: 'allowed' })
  expect(broker.decide).toHaveBeenCalledWith('p1', 'allow', 'mcp', 'ok')
  expect(() => service.decideApproval('p1', { optionId: 'allow' }, 'mobile')).toThrow(status(409))
  expect(() => service.decideApproval('p1', { optionId: 'bad' }, 'mobile')).toThrow(status(409))
  expect(() => service.decideApproval('p1', {}, 'mobile')).toThrow(status(400))
})

it('validates usage ranges and drops chart series', () => {
  expect(service.getUsage(7, 'model')).toEqual({ totals: { tokens: 3 } })
  expect(() => service.getUsage(8, 'model')).toThrow(status(400))
  expect(() => service.getUsage(7, null)).toThrow(status(400))
})

it('exposes settings without remote configuration or secrets', () => {
  settingsStore.set({ mcpServers: [{ id: 'x', env: { KEY: 'plainvalue' } }] as never })
  const settings = service.publicSettings()
  expect(settings).not.toHaveProperty('mobileServer')
  expect(settings).not.toHaveProperty('mcpEndpoint')
  expect(JSON.stringify(settings)).not.toContain('plainvalue')
})

it('limits projects to registered ones', () => {
  expect(service.requireProject('/repo')).toBe('/repo')
  expect(() => service.requireProject('/etc')).toThrow(status(404))
})

it('advertises application compatibility and never promises control replay', async () => {
  const { connectionCapabilities, acceptsProtocol } = await import('./service')
  expect(connectionCapabilities()).toMatchObject({ protocolVersion: 1, minProtocolVersion: 1, controlReplay: false })
  expect(acceptsProtocol('1')).toBe(true)
  expect(acceptsProtocol(undefined)).toBe(true)
  expect(acceptsProtocol('2')).toBe(false)
  expect(acceptsProtocol('')).toBe(false)
})
