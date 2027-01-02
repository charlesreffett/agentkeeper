import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RemoteContext, RemoteDispatch } from '../shared/remote-assignment'

const mocks = vi.hoisted(() => ({
  userData: '', enabled: true, authorized: true,
  startSession: vi.fn(), sendInput: vi.fn(), interruptSession: vi.fn(), getActiveSession: vi.fn(),
  removeQueued: vi.fn(), listQueued: vi.fn(), getSession: vi.fn(), getAgent: vi.fn(), getAssignment: vi.fn(),
  worktreeHead: vi.fn(), createWorktree: vi.fn(), setWorktreeOwner: vi.fn(), status: vi.fn(),
  permissionModeFor: vi.fn(), unrestrictedDelegation: vi.fn(), refreshAvailableModels: vi.fn(),
  knownCommits: vi.fn(), bundleCommits: vi.fn(), readChunk: vi.fn(), releaseIncoming: vi.fn(),
}))
vi.mock('./runtime/environment', () => ({ runtimePaths: () => ({ userData: mocks.userData }) }))
vi.mock('./agent', () => mocks)
vi.mock('./session-registry', () => mocks)
vi.mock('./session-assignments', () => mocks)
vi.mock('./worktrees', () => mocks)
vi.mock('./git-bundles', () => mocks)
vi.mock('./models', () => mocks)
vi.mock('./permission-modes', () => mocks)
vi.mock('./settings', () => ({ settingsStore: { get: () => ({ sessionOrchestrationEnabled: mocks.enabled }) } }))
vi.mock('./store', () => ({ recentProjectsStore: { list: () => [{ path: '/repo' }] } }))
vi.mock('node:child_process', () => ({
  execFile: (_cmd: string, args: string[], done: (error: Error | null, output?: object) => void) => {
    const status = mocks.status(args)
    if (status instanceof Error) done(status)
    else done(null, { stdout: status })
  },
}))

const projectId = createHash('sha256').update('/repo').digest('hex')
const peer = (peerId: string) => ({ peerId, host: peerId, owner: 'owner', profile: 'test' })
const context: RemoteContext = {
  source: peer('source'), destination: peer('destination'), linkId: 'link',
  projects: [{ id: projectId, name: 'Project' }], authorized: () => mocks.authorized,
}
const dispatch: RemoteDispatch = {
  id: randomUUID(), workerSessionId: randomUUID(), parentSessionId: 'parent', followUp: false,
  title: 'Review', assignment: 'Review this code', projectId, revision: 'a'.repeat(40),
  harnessId: 'codex', model: 'example', permissionMode: 'full', isolation: 'shared',
  allowDelegation: false, route: ['source'],
}
const { id, workerSessionId } = dispatch
const code = { base: dispatch.revision, head: 'c'.repeat(40), commits: 2, dirty: false, size: 10, sha256: 'd'.repeat(64) }
let workers: typeof import('./remote-workers')
const run = (changes: Partial<RemoteDispatch> = {}) =>
  workers.handleRemoteRequest(context, { kind: 'dispatch', dispatch: { ...dispatch, ...changes } })
const request = (kind: 'cancel' | 'status' | 'ack', ctx = context) =>
  workers.handleRemoteRequest(ctx, { kind, id, workerSessionId })
async function restart() {
  vi.resetModules()
  workers = await import('./remote-workers')
}

beforeEach(async () => {
  vi.resetAllMocks()
  mocks.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-workers-'))
  mocks.enabled = mocks.authorized = true
  mocks.listQueued.mockReturnValue([])
  mocks.status.mockReturnValue('')
  mocks.worktreeHead.mockResolvedValue(dispatch.revision)
  mocks.knownCommits.mockImplementation(async (_repo: string, commits: string[]) => commits)
  mocks.bundleCommits.mockResolvedValue(code)
  mocks.permissionModeFor.mockResolvedValue('full')
  mocks.unrestrictedDelegation.mockResolvedValue(true)
  mocks.refreshAvailableModels.mockResolvedValue({ status: 'ready', harnessId: 'codex', models: [{ value: 'example' }] })
  await restart()
})
afterEach(() => fs.rmSync(mocks.userData, { recursive: true, force: true }))

it('reserves concurrent retries, exposes a local worker and retains the result through restart and repeated ack', async () => {
  mocks.startSession.mockImplementation(() => {
    expect(workers.inboundAssignment(workerSessionId)).toEqual(dispatch)
    workers.updateInboundAssignment(id, workerSessionId, 'running')
  })
  const results = await Promise.all([run(), run()])
  expect(results.map(r => r.status)).toEqual(['running', 'running'])
  expect(mocks.startSession).toHaveBeenCalledWith(expect.objectContaining({
    localId: workerSessionId, projectPath: '/repo', initialPrompt: expect.stringContaining(id),
    permissionMode: 'full', harnessId: 'codex', model: 'example',
  }), { title: '[source → destination] Review', inputUuid: id })
  expect(workers.updateInboundAssignment(id, 'wrong', 'completed')).toBe(false)
  expect(workers.updateInboundAssignment(id, workerSessionId, 'completed', 'evidence')).toBe(true)
  expect(workers.updateInboundAssignment(id, workerSessionId, 'failed')).toBe(false)
  await restart()
  expect(await request('status')).toMatchObject({ status: 'completed', result: 'evidence' })
  expect(await request('ack')).toEqual(await request('ack'))
  await restart()
  expect((await run()).status).toBe('completed')
  expect(mocks.startSession).toHaveBeenCalledTimes(1)
})

it('does not disclose results or stop another grant’s worker', async () => {
  await run()
  workers.updateInboundAssignment(id, workerSessionId, 'blocked', 'private')
  for (const changed of [{ linkId: 'other' }, { source: peer('other') }, { projects: [] }, { authorized: () => false }]) {
    expect(await request('cancel', { ...context, ...changed })).toMatchObject({ status: 'unknown', result: null })
  }
  expect((await run({ assignment: 'changed' })).status).toBe('unknown')
  expect(mocks.interruptSession).not.toHaveBeenCalled()
})

it.each([
  'grant', 'settings', 'project', 'revision', 'dirty', 'git failure', 'permissions', 'model', 'local worker',
  'cycle', 'depth', 'further delegation', 'wrong source', 'revoked during preparation',
])('rejects unsafe dispatch before execution (%s)', async reason => {
  const changes: Partial<RemoteDispatch> = {}
  switch (reason) {
    case 'grant': mocks.authorized = false; break
    case 'settings': mocks.enabled = false; break
    case 'project': changes.projectId = 'b'.repeat(64); break
    case 'revision': changes.revision = 'b'.repeat(40); break
    case 'dirty': mocks.status.mockReturnValue('?? untracked'); break
    case 'git failure': mocks.status.mockReturnValue(new Error('private path')); break
    case 'permissions': mocks.unrestrictedDelegation.mockResolvedValue(false); break
    case 'model': changes.model = 'missing'; break
    case 'local worker': mocks.getSession.mockReturnValue({}); break
    case 'cycle': changes.route = ['destination', 'source']; break
    case 'depth': changes.route = ['one', 'two', 'source']; break
    case 'further delegation': changes.route = ['one', 'source']; changes.allowDelegation = true; break
    case 'wrong source': changes.route = ['one']; break
    case 'revoked during preparation': mocks.status.mockImplementation(() => { mocks.authorized = false; return '' })
  }
  const reply = await run(changes)
  expect(reply.status).toBe(mocks.authorized ? 'not_started' : 'unknown')
  expect(reply.result ?? '').not.toContain('private path')
  expect(workers.inboundAssignment(workerSessionId)).toBeUndefined()
  expect(mocks.startSession).not.toHaveBeenCalled()
})

it('checks the pinned isolated checkout, skips setup and keeps explicit delegation permission on follow-up', async () => {
  const options = { isolation: 'worktree', allowDelegation: true } as const
  mocks.createWorktree.mockResolvedValue({ path: '/isolated' })
  await run(options)
  expect(mocks.createWorktree).toHaveBeenCalledWith('/repo', expect.objectContaining({ baseRef: dispatch.revision, skipSetup: true }))
  expect(mocks.worktreeHead.mock.calls).toEqual([['/isolated']])
  expect(mocks.setWorktreeOwner).toHaveBeenCalledWith('/isolated', workerSessionId)
  expect(workers.canLead(workerSessionId)).toBe(true)
  workers.updateInboundAssignment(id, workerSessionId, 'completed', 'ready')
  expect(workers.canLead(workerSessionId)).toBe(false)
  await restart()
  mocks.getSession.mockReturnValue({ ...dispatch, projectPath: '/repo', worktreePath: '/isolated' })
  const follow = { ...options, followUp: true, id: randomUUID() }
  expect((await run({ ...follow, id: randomUUID(), parentSessionId: 'other' })).status).toBe('not_started')
  mocks.worktreeHead.mockRejectedValueOnce(new Error('worktree removed'))
  expect((await run(follow)).status).toBe('not_started')
  const retry = { ...follow, attemptId: randomUUID() }
  expect((await run(retry)).status).toBe('queued')
  expect((await run(follow)).status).toBe('not_started')
  expect((await run(retry)).status).toBe('queued')
  expect(workers.inboundAssignment(workerSessionId)).toMatchObject({ id: follow.id, allowDelegation: true })
  expect(mocks.sendInput).toHaveBeenCalledWith(workerSessionId, expect.stringContaining(follow.id), undefined, { inputUuid: follow.id })
  expect(mocks.sendInput).toHaveBeenCalledTimes(1)
  expect(mocks.createWorktree).toHaveBeenCalledTimes(1)
})

it('only marks cancellation after confirmation for the matching turn', async () => {
  await run()
  workers.updateInboundAssignment(id, workerSessionId, 'running')
  mocks.getActiveSession.mockReturnValue({ turnMessage: { uuid: 'owner-turn' } })
  expect((await request('cancel')).status).toBe('running')
  expect(mocks.interruptSession).not.toHaveBeenCalled()
  mocks.getActiveSession.mockReturnValue({ turnMessage: { uuid: id } })
  mocks.interruptSession.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  expect((await request('cancel')).status).toBe('running')
  expect((await request('cancel')).status).toBe('interrupted')
  expect((await request('cancel')).status).toBe('interrupted')
  expect(mocks.interruptSession).toHaveBeenCalledTimes(2)
})

it('keeps durable queued turns on restart and withdraws only the requested input', async () => {
  await run()
  mocks.listQueued.mockReturnValue([{ id }])
  await restart()
  expect((await request('status')).status).toBe('queued')
  expect((await request('cancel')).status).toBe('interrupted')
  expect(mocks.removeQueued).toHaveBeenCalledWith(id)
  expect(mocks.interruptSession).not.toHaveBeenCalled()
})

it('never relaunches an interrupted turn after restart', async () => {
  await run()
  workers.updateInboundAssignment(id, workerSessionId, 'running')
  await restart()
  expect((await run()).status).toBe('interrupted')
  expect(mocks.startSession).toHaveBeenCalledTimes(1)
})

it('allows a fresh worker only after confirmed nonexecution and retains the old response', async () => {
  mocks.status.mockReturnValueOnce(' M dirty')
  expect((await run()).status).toBe('not_started')
  const retry = { workerSessionId: randomUUID() }
  expect((await run(retry)).status).toBe('queued')
  expect((await run()).status).toBe('not_started')
  expect((await run({ workerSessionId: randomUUID() })).status).toBe('unknown')
  expect(mocks.startSession).toHaveBeenCalledTimes(1)
  expect(mocks.startSession.mock.calls[0]?.[0].localId).toBe(retry.workerSessionId)
})

it('rejects a default or restricted stub mode even when the test harness is enabled', async () => {
  vi.stubEnv('AGENTKEEPER_STUB_HARNESS', '1')
  try {
    mocks.refreshAvailableModels.mockResolvedValue({ status: 'ready', harnessId: 'stub', models: [{ value: 'stub' }] })
    const stub = { harnessId: 'stub', model: 'stub' }
    expect((await run({ ...stub, permissionMode: null })).status).toBe('not_started')
    expect((await run({ ...stub, workerSessionId: randomUUID(), permissionMode: 'ask' })).status).toBe('not_started')
    expect((await run({ ...stub, workerSessionId: randomUUID(), permissionMode: 'bypassPermissions' })).status).toBe('queued')
    expect(mocks.startSession).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllEnvs()
  }
})

it('honors a cancellation received during target checks before starting the worker', async () => {
  const dispatching = run()
  expect((await request('cancel')).status).toBe('interrupted')
  expect((await dispatching).status).toBe('interrupted')
  expect(mocks.startSession).not.toHaveBeenCalled()
  expect(mocks.interruptSession).not.toHaveBeenCalled()
})

it('recognizes a retry with an omitted model after a restart', async () => {
  await run({ model: undefined })
  workers.updateInboundAssignment(id, workerSessionId, 'completed', 'done')
  await restart()
  expect((await run({ model: undefined })).status).toBe('completed')
  expect(mocks.startSession).toHaveBeenCalledTimes(1)
})

it('returns committed work once the turn ends and serves it only to its own link', async () => {
  mocks.createWorktree.mockResolvedValue({ path: '/isolated' })
  await run({ isolation: 'worktree' })
  expect(mocks.startSession.mock.calls[0]![0].initialPrompt).toContain('Commit any file changes')
  mocks.getActiveSession.mockReturnValue({ turnMessage: { uuid: id } })
  workers.updateInboundAssignment(id, workerSessionId, 'completed', 'done')
  expect(await request('status')).toMatchObject({ status: 'completed', code: 'pending' })
  expect(mocks.bundleCommits).not.toHaveBeenCalled()
  mocks.getActiveSession.mockReturnValue({ turnMessage: null })
  expect(await request('status')).toMatchObject({ status: 'completed', code })
  await restart()
  expect(await request('status')).toMatchObject({ code })
  expect(mocks.bundleCommits).toHaveBeenCalledTimes(1)

  mocks.readChunk.mockResolvedValue(Buffer.from('bundle'))
  const download = { kind: 'download', id, workerSessionId, offset: 0 } as const
  expect(await workers.readWorkerCode(context, download)).toEqual({ id, data: Buffer.from('bundle').toString('base64') })
  for (const other of [{ linkId: 'other' }, { source: peer('other') }, { projects: [] }]) {
    expect(await workers.readWorkerCode({ ...context, ...other }, download)).not.toHaveProperty('data')
  }
  expect(await workers.readWorkerCode(context, { ...download, offset: code.size })).not.toHaveProperty('data')
})

it('keeps the report when commits cannot be bundled, and returns no code from a shared checkout', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.createWorktree.mockResolvedValue({ path: '/isolated' })
  mocks.bundleCommits.mockRejectedValue(new Error('rewritten history'))
  await run({ isolation: 'worktree' })
  workers.updateInboundAssignment(id, workerSessionId, 'completed', 'done')
  expect(await request('status')).toMatchObject({ status: 'completed', result: 'done', code: 'failed' })
  const shared = { id: randomUUID(), workerSessionId: randomUUID() }
  await run(shared)
  workers.updateInboundAssignment(shared.id, shared.workerSessionId, 'completed', 'done')
  expect(await workers.handleRemoteRequest(context, { kind: 'status', ...shared })).not.toHaveProperty('code')
})

it('freezes the previous result before a follow-up builds on it', async () => {
  mocks.createWorktree.mockResolvedValue({ path: '/isolated' })
  await run({ isolation: 'worktree' })
  workers.updateInboundAssignment(id, workerSessionId, 'completed', 'done')
  mocks.getSession.mockReturnValue({ ...dispatch, projectPath: '/repo', worktreePath: '/isolated' })
  mocks.worktreeHead.mockResolvedValue(code.head)
  mocks.sendInput.mockImplementation(() => { expect(mocks.bundleCommits).toHaveBeenCalledTimes(1) })
  expect((await run({ isolation: 'worktree', followUp: true, id: randomUUID() })).status).toBe('queued')
  expect(mocks.sendInput).toHaveBeenCalledTimes(1)
})

it('does not launch when the requested commit never arrived', async () => {
  mocks.knownCommits.mockResolvedValue([])
  expect((await run({ isolation: 'worktree' })).status).toBe('not_started')
  expect(mocks.createWorktree).not.toHaveBeenCalled()
})

it.each([['read', 'read-only'], ['edit', 'workspace-write']] as const)('enforces the receiver’s %s grant even if the sender requests full access', async (access, mode) => {
  const { accessCeiling } = await import('./access-ceiling')
  mocks.permissionModeFor.mockResolvedValue(mode)
  let ceiling
  mocks.startSession.mockImplementation(() => { ceiling = accessCeiling() })
  const result = await workers.handleRemoteRequest({ ...context, access }, { kind: 'dispatch', dispatch })
  expect(result.status).toBe('queued')
  expect(mocks.startSession).toHaveBeenCalledWith(expect.objectContaining({ permissionMode: mode }), expect.anything())
  expect(ceiling).toBe(access)
  expect(accessCeiling()).toBeNull()
})

it('refuses a harness fallback to full access under a limited grant', async () => {
  const result = await workers.handleRemoteRequest({ ...context, access: 'read' }, { kind: 'dispatch', dispatch })
  expect(result.status).toBe('not_started')
  expect(mocks.startSession).not.toHaveBeenCalled()
})
