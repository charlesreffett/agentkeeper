import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

const agent = vi.hoisted(() => ({ startSession: vi.fn(), sendInput: vi.fn(), interruptSession: vi.fn() }))
vi.mock('electron', () => ({
  webContents: { getAllWebContents: () => [] },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: Object.assign(class {}, { isSupported: () => false }),
}))
vi.mock('./agent', () => ({ ...agent, listQueued: () => [], removeQueued: async () => {} }))
vi.mock('./settings', () => ({ settingsStore: { get: () => ({ sessionOrchestrationEnabled: true }) } }))
vi.mock('./project-actions', () => ({
  releasePortOffset: () => {},
  runWorktreeCreatedHooks: async () => ({ outcome: 'none' }),
  runWorktreeRemovingHooks: async () => ({ outcome: 'none' }),
}))

import { configureRuntimeEnvironment } from './runtime/environment'
import { getRawSqlite, initDb } from './db/index'
import { dispatchSessionAssignments, type ManagedAssignmentRequest } from './orchestrator'

vi.setConfig({ testTimeout: 20_000 })

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-session-dispatch-'))
const repo = path.join(root, 'repo')

const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const delegateBranches = () => git('for-each-ref', '--format=%(refname:short)', 'refs/heads/agentkeeper').split('\n').filter(Boolean)
const request = (key: string, extra: Partial<ManagedAssignmentRequest> = {}): ManagedAssignmentRequest =>
  ({ key, title: key, assignment: 'Work', isolation: 'worktree', baseRef: 'origin/main', ...extra })
const dispatch = (...requests: ManagedAssignmentRequest[]) => dispatchSessionAssignments('parent', requests)

function addSession(id: string, parentId: string | null = null): void {
  getRawSqlite().prepare(`INSERT INTO sessions (local_id, parent_session_id, project_path, harness_id, status, started_at, last_activity_at)
    VALUES (?, ?, ?, 'claude-code', 'idle', 1, 1)`).run(id, parentId, repo)
}

beforeAll(async () => {
  configureRuntimeEnvironment({ paths: { userData: root, temp: root }, info: { version: 'test', packaged: false } })
  fs.mkdirSync(path.join(root, 'db'))
  await initDb(path.join(root, 'db'), 'test')
  const origin = path.join(root, 'origin')
  fs.mkdirSync(origin)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: origin })
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-q', '-m', 'initial'], { cwd: origin })
  execFileSync('git', ['clone', '-q', origin, repo])
})
afterAll(() => {
  getRawSqlite().close()
  fs.rmSync(root, { recursive: true, force: true })
})
beforeEach(() => {
  getRawSqlite().exec('DELETE FROM session_assignments; DELETE FROM sessions')
  addSession('parent')
  agent.startSession.mockReset().mockImplementation(async ({ localId }: { localId: string }) => { addSession(localId, 'parent') })
  agent.sendInput.mockReset()
  for (const branch of delegateBranches()) {
    git('worktree', 'remove', '--force', path.join(`${repo}--worktrees`, branch))
    git('branch', '-D', branch)
  }
})

it('starts every worktree assignment of one call', async () => {
  const results = await dispatch(request('a'), request('b'), request('c'), request('d'))
  expect(results.map((result) => result.status)).toEqual(['queued', 'queued', 'queued', 'queued'])
  expect(agent.startSession).toHaveBeenCalledTimes(4)
  expect(delegateBranches()).toHaveLength(4)
})

it('retries an assignment under its key when the worktree could not be created', async () => {
  const [failed] = await dispatch(request('retry', { baseRef: 'origin/missing' }))
  expect(failed).toMatchObject({ status: 'not_started' })
  expect(agent.startSession).not.toHaveBeenCalled()

  const [first, second] = await Promise.all([dispatch(request('retry')), dispatch(request('retry'))])
  expect(first[0]).toMatchObject({ id: (failed as { id: string }).id, status: 'queued', result: null })
  expect(first[0]).not.toHaveProperty('reused')
  expect(second[0]).toMatchObject({ reused: true })
  expect(agent.startSession).toHaveBeenCalledTimes(1)
})

it('retries when the worker could not be launched, keeping the worktree for inspection', async () => {
  agent.startSession.mockRejectedValueOnce(new Error('launch failed'))
  expect(await dispatch(request('launch'))).toMatchObject([{ status: 'not_started', result: 'launch failed' }])
  expect(delegateBranches()).toHaveLength(1)
  expect(await dispatch(request('launch'))).toMatchObject([{ status: 'queued' }])
})

it('never repeats a worker that started, even after its chat is deleted', async () => {
  agent.startSession.mockImplementationOnce(async ({ localId }: { localId: string }) => {
    addSession(localId, 'parent')
    throw new Error('stopped early')
  })
  expect(await dispatch(request('started'))).toMatchObject([{ status: 'failed' }])
  expect(delegateBranches()).toHaveLength(1)
  getRawSqlite().exec("DELETE FROM sessions WHERE local_id != 'parent'")
  expect(await dispatch(request('started'))).toMatchObject([{ status: 'failed', reused: true }])
  expect(agent.startSession).toHaveBeenCalledTimes(1)
})

it('does not resend a follow-up whose delivery is uncertain', async () => {
  addSession('worker', 'parent')
  agent.sendInput.mockRejectedValueOnce(new Error('connection lost'))
  const followUp = request('follow-up', { sessionId: 'worker', isolation: 'shared', baseRef: undefined })
  expect(await dispatch(followUp)).toMatchObject([{ status: 'failed' }])
  expect(await dispatch(followUp)).toMatchObject([{ status: 'failed', reused: true }])
  expect(agent.sendInput).toHaveBeenCalledTimes(1)
})
