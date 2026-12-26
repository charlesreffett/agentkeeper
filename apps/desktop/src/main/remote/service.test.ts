import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccessLevel, Agent, Approval, Session } from '../../shared/ipc-contract'

const dir = vi.hoisted(() => `${process.env.TMPDIR ?? '/tmp'}/ak-service-${process.pid}`)
const agent = vi.hoisted(() => ({
  startSession: vi.fn(async (_params: unknown) => 'started'),
  sendInput: vi.fn(async () => {}),
  steerInput: vi.fn(async () => {}),
  interruptSession: vi.fn(async () => true),
  dismissSessionError: vi.fn(),
  removeQueued: vi.fn(async () => { throw new Error('already delivered') }),
  updateQueued: vi.fn(async () => {}),
  sendQueuedNow: vi.fn(async () => {}),
  running: new Set<string>(),
  access: 'full' as AccessLevel,
}))
const broker = vi.hoisted(() => ({ pending: [] as unknown[], decide: vi.fn() }))
const transcript = vi.hoisted(() => ({ events: [] as unknown[] }))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('../runtime/environment', () => ({ runtimePaths: () => ({ userData: dir, temp: dir }), runtimeInfo: () => ({ version: '1.0.0', packaged: false }) }))
vi.mock('../agent', () => ({
  ...agent,
  agentAccess: () => agent.access,
  assertAgentAccess: () => {},
  getActiveSessionsBySessionLocalId: (id: string) => (agent.running.has(id) ? [{}] : []),
  listActiveSessions: () => [],
  listQueued: () => [],
  listUsageLimitHolds: () => [],
  setUsageLimitAutoContinue: () => null,
}))
const gates = vi.hoisted(() => ({ decide: vi.fn(() => true) }))
vi.mock('../workflows/runtime', () => ({ workflowEngine: { waitingGates: () => [{ runId: 'run', stepId: 'review' }], decideGate: gates.decide } }))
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
vi.mock('../permission-modes', () => ({
  getPermissionModes: async () => ['bypassPermissions', 'acceptEdits', 'dontAsk', 'manual', 'plan'].map((value) => ({ value, label: value, ...(value === 'bypassPermissions' ? { isDefault: true } : {}) })),
}))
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
import { withAccessCeiling } from '../access-ceiling'
import { decideApproval as decideFromRuntime } from '../runtime/session-api'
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

  it('dismisses an error for a session or one agent', async () => {
    await service.dismissError('s1')
    expect(agent.dismissSessionError).toHaveBeenLastCalledWith('s1')
    agent.dismissSessionError.mockImplementationOnce(() => { throw new Error('resuming') })
    await expect(service.dismissError('s1')).rejects.toEqual(status(409))
    await expect(service.dismissError('nope')).rejects.toEqual(status(404))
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

describe('limited devices', () => {
  const base = { projectPath: '/repo', prompt: 'go' }
  const startedMode = () => (agent.startSession.mock.calls.at(-1)![0] as { permissionMode?: string }).permissionMode

  it('starts in the most useful mode the device may use', async () => {
    for (const [ceiling, mode] of [['edit', 'acceptEdits'], ['ask', 'manual'], ['read', 'plan']] as const) {
      await withAccessCeiling(ceiling, () => service.createSession(base))
      expect(startedMode()).toBe(mode)
    }
  })

  it('refuses more access, agencies, and projects the owner did not add', async () => {
    for (const input of [
      { ...base, permissionMode: 'bypassPermissions' as const }, { ...base, permissionMode: 'acceptEdits' as const },
      { ...base, permissionMode: 'made-up' as never }, { ...base, agencyKey: 'project:team' },
    ]) await expect(withAccessCeiling('ask', () => service.createSession(input))).rejects.toEqual(status(403))
    await expect(withAccessCeiling('ask', () => service.createSession({ ...base, projectPath: '/elsewhere' }))).rejects.toEqual(status(404))
    expect(agent.startSession).not.toHaveBeenCalled()
  })

  it('lets a limited device reject a workflow gate but not approve it', () => {
    const answer = { runId: 'run', stepId: 'review', attempt: 1 }
    withAccessCeiling('edit', () => {
      expect(service.listWorkflowGates()).toEqual([{ runId: 'run', stepId: 'review', permitted: false }])
      expect(() => service.decideWorkflowGate({ ...answer, approved: true })).toThrow('full access')
      expect(gates.decide).not.toHaveBeenCalled()
      expect(service.decideWorkflowGate({ ...answer, approved: false })).toEqual({ ok: true })
    })
    withAccessCeiling('full', () => expect(service.decideWorkflowGate({ ...answer, approved: true })).toEqual({ ok: true }))
    expect(service.listWorkflowGates()).toMatchObject([{ permitted: true }])
    expect(() => service.decideWorkflowGate({ ...answer, approved: 'yes' })).toThrow('required')
    gates.decide.mockReturnValueOnce(false)
    expect(() => service.decideWorkflowGate({ ...answer, approved: true })).toThrow('no longer waits')
  })

  describe('approvals', () => {
    const workspace = path.join(dir, 'approvals')
    const approval = (request: object) => {
      broker.pending = [{ id: 'p', agentLocalId: 'ap', sessionLocalId: 'ap', request: {
        kind: 'file-edit', filePaths: [path.join(workspace, 'a.ts')],
        options: [{ id: 'once', decision: 'allow', scope: 'once' }, { id: 'session', decision: 'allow', scope: 'session' }, { id: 'deny', decision: 'deny', scope: 'once' }],
        ...request,
      } }]
    }
    const decide = (optionId: string, level: AccessLevel = 'ask', message?: string) =>
      withAccessCeiling(level, () => service.decideApproval('p', { optionId, message }, 'mobile'))

    beforeAll(() => {
      fs.mkdirSync(workspace, { recursive: true })
      registry.registerSession(session('ap', { projectPath: workspace }))
    })
    beforeEach(() => { agent.access = 'ask'; broker.decide.mockReturnValue({ id: 'p' }) })

    it('allows one edit to a workspace file', () => {
      approval({})
      expect(decide('once')).toEqual({ id: 'p' })
    })

    it('refuses everything that would act as more than an edit', () => {
      const attempts: Array<[object, string, AccessLevel?]> = [
        [{}, 'session'], [{}, 'once', 'read'],
        [{ kind: 'command', command: 'ls' }, 'once'], [{ kind: 'network' }, 'once'], [{ kind: 'plan' }, 'once'], [{ kind: 'tool' }, 'once'],
        [{ filePaths: undefined }, 'once'], [{ filePaths: ['/etc/hosts'] }, 'once'], [{ filePaths: [path.join(workspace, '.git/config')] }, 'once'],
      ]
      for (const [request, option, level] of attempts) {
        approval(request)
        expect(() => decide(option, level)).toThrow(status(403))
        expect(() => withAccessCeiling(level ?? 'ask', () => decideFromRuntime({ id: 'p', optionId: option }, 'desktop'))).toThrow(status(403))
      }
      agent.access = 'full'
      approval({})
      expect(() => decide('once')).toThrow(status(403))
      expect(broker.decide).not.toHaveBeenCalled()
    })

    it('always lets a device refuse, but not slip text to an agent it may not drive', () => {
      agent.access = 'full'
      approval({ kind: 'command', command: 'ls' })
      expect(decide('deny')).toEqual({ id: 'p' })
      expect(() => decide('deny', 'ask', 'run this instead')).toThrow(status(403))
    })

    it('tells a limited device which answers it may give, and what each session needs', () => {
      const permitted = (level: AccessLevel | null) => {
        const list = () => service.listApprovals() as Array<{ request: { options: Array<{ id: string; permitted?: boolean }> } }>
        const [first] = level ? withAccessCeiling(level, list) : list()
        return first!.request.options.map((option) => option.permitted)
      }
      approval({})
      expect(permitted('ask')).toEqual([true, false, true])
      expect(permitted(null)).toEqual([undefined, undefined, undefined])
      approval({ kind: 'command', command: 'ls' })
      expect(permitted('ask')).toEqual([false, false, true])
      agent.access = 'full'
      expect(withAccessCeiling('ask', () => service.getSessionDetail('ap'))).toMatchObject({ access: 'full' })
      expect(service.getSessionDetail('ap')).not.toHaveProperty('access')
    })
  })
})
