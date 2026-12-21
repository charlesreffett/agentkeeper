import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const live = vi.hoisted(() => ({
  users: [] as Array<{ cwd: string; agentLocalId: string; sessionLocalId: string; parked: boolean }>,
  projects: [] as Array<{ path: string; remotes: Array<{ repository: string }> }>,
}))
vi.mock('electron', () => ({
  webContents: { getAllWebContents: () => [] },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: Object.assign(class {}, { isSupported: () => false }),
}))
vi.mock('./agent', () => ({
  forgetSessionApprovals: () => {},
  getActiveSessionsBySessionLocalId: () => [],
  interruptSession: async () => {},
  listLiveWorkspaceUsers: () => live.users,
  listUsageLimitHolds: () => [],
  terminateSession: async () => {},
}))
vi.mock('./orchestrator', () => ({ disposeAgencyRuntime: async () => {}, listBusyAgencyRuntimes: () => [] }))
vi.mock('./approvals', () => ({ approvalBroker: { listPending: () => [] } }))
vi.mock('./project-actions', () => ({
  releasePortOffset: () => {},
  runWorktreeCreatedHooks: async () => ({ outcome: 'none' }),
  runWorktreeRemovingHooks: async () => ({ outcome: 'none' }),
  liveRunsIn: () => [],
  stopServersIn: async () => {},
}))
vi.mock('./plans', () => ({
  completePlan: async () => true,
  getPlan: async () => null,
  listPlans: async () => [],
  planSessionIds: () => [],
}))
vi.mock('./store', () => ({ recentProjectsStore: { list: () => live.projects } }))
vi.mock('./settings', () => ({ settingsStore: { get: () => ({ taskCleanupTrigger: 'ask', notifications: 'disabled' }) } }))

import { getRawSqlite, initDb } from './db/index'
import { createWorktree, getWorktreeRecord, recordWorktree } from './worktrees'
import { executeCleanup, listCleanupOffers, onPullRequestMerged, previewCleanup, resumeInterruptedCleanups } from './task-cleanup'
import { canonicalPath } from './canonical-path'

const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-task-cleanup-db-'))
const roots: string[] = []
let sequence = 0

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim()
}

function repo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-task-cleanup-repo-'))
  roots.push(root)
  git(root, 'init', '-q', '-b', 'main')
  git(root, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-q', '-m', 'initial')
  return root
}

function addSession(project: string, worktreePath: string, id = `session-${++sequence}`): string {
  const db = getRawSqlite()
  const now = Date.now()
  db.prepare(`INSERT INTO sessions (local_id, project_path, worktree_path, harness_id, status, started_at, last_activity_at)
    VALUES (?, ?, ?, 'codex', 'idle', ?, ?)`).run(id, project, worktreePath, now, now)
  db.prepare(`INSERT INTO agents (local_id, session_local_id, status, started_at, last_activity_at)
    VALUES (?, ?, 'idle', ?, ?)`).run(id, id, now, now)
  return id
}

async function worktree(project: string, id: string): Promise<string> {
  return (await createWorktree(project, { branchRequest: `cleanup-${++sequence}`, baseRef: 'main', createdBySession: id, skipSetup: true })).path
}

function commit(worktreePath: string, name: string): string {
  fs.writeFileSync(path.join(worktreePath, name), name)
  git(worktreePath, 'add', name)
  git(worktreePath, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', name)
  return git(worktreePath, 'rev-parse', 'HEAD')
}

beforeAll(async () => { await initDb(dbDir, 'test') })
afterEach(() => {
  live.users = []
  live.projects = []
  getRawSqlite().exec('DROP TABLE IF EXISTS review_notes')
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(`${root}--worktrees`, { recursive: true, force: true })
  }
})
afterAll(() => { getRawSqlite().close(); fs.rmSync(dbDir, { recursive: true, force: true }) })

describe('task cleanup with real Git worktrees', () => {
  it('removes a merged worktree', async () => {
    const project = repo()
    const id = addSession(project, '')
    const wt = await worktree(project, id)
    getRawSqlite().prepare('UPDATE sessions SET worktree_path = ? WHERE local_id = ?').run(wt, id)
    commit(wt, 'merged.txt')
    git(project, 'merge', '-q', '--ff-only', path.basename(wt))
    const report = await executeCleanup({ kind: 'session', id })
    expect(report.worktrees[0]).toMatchObject({ outcome: 'removed', prunedTurnRefs: 0, archivedReviewNotes: 0 })
    expect(fs.existsSync(wt)).toBe(false)
  })

  it('tags an unmerged head and removes its worktree', async () => {
    const project = repo()
    const id = addSession(project, '')
    const wt = await worktree(project, id)
    getRawSqlite().prepare('UPDATE sessions SET worktree_path = ? WHERE local_id = ?').run(wt, id)
    const head = commit(wt, 'unmerged.txt')
    const report = await executeCleanup({ kind: 'session', id })
    expect(report.worktrees[0]?.outcome).toBe('removed')
    const tag = report.worktrees[0]?.archiveTag
    expect(tag).toMatch(/^archive\//)
    expect(git(project, 'rev-parse', tag!)).toBe(head)
  })

  it('keeps dirty worktrees and worktrees shared with a live second session', async () => {
    const project = repo()
    const id = addSession(project, '')
    const wt = await worktree(project, id)
    getRawSqlite().prepare('UPDATE sessions SET worktree_path = ? WHERE local_id = ?').run(wt, id)
    commit(wt, 'work.txt')
    fs.writeFileSync(path.join(wt, 'untracked.txt'), 'keep')
    const dirty = await executeCleanup({ kind: 'session', id })
    expect(dirty.worktrees[0]?.reasons.some((reason) => reason.code === 'untracked-files')).toBe(true)
    expect(fs.existsSync(wt)).toBe(true)
    fs.rmSync(path.join(wt, 'untracked.txt'))
    const other = addSession(project, wt)
    live.users = [{ cwd: wt, agentLocalId: other, sessionLocalId: other, parked: false }]
    const shared = await executeCleanup({ kind: 'session', id })
    expect(shared.worktrees[0]?.reasons.some((reason) => reason.code === 'live-session')).toBe(true)
    expect(fs.existsSync(wt)).toBe(true)
  })

  it('resumes after removal and prunes refs and archives future review notes once', async () => {
    const project = repo()
    const id = addSession(project, '')
    const wt = await worktree(project, id)
    getRawSqlite().prepare('UPDATE sessions SET worktree_path = ? WHERE local_id = ?').run(wt, id)
    commit(wt, 'recovery.txt')
    const ref = `refs/agentkeeper/turns/${id}/1-start`
    git(project, 'update-ref', ref, 'HEAD')
    const db = getRawSqlite()
    db.exec("CREATE TABLE review_notes (id TEXT PRIMARY KEY, worktree_path TEXT NOT NULL, status TEXT NOT NULL)")
    db.prepare('INSERT INTO review_notes VALUES (?, ?, ?)').run('note-1', canonicalPath(wt), 'sent')
    git(project, 'tag', `archive/${path.basename(wt)}`, git(wt, 'rev-parse', 'HEAD'))
    git(project, 'worktree', 'remove', wt)
    const scope = { kind: 'session' as const, id }
    const report = { runId: 'crash-run', scope, status: 'running', stoppedSessions: [], worktrees: [], planCompleted: null, startedAt: Date.now(), endedAt: null }
    db.prepare(`INSERT INTO cleanup_runs (id, scope_kind, scope_id, project_path, status, plan, options, journal, report, started_at)
      VALUES (?, 'session', ?, ?, 'running', ?, '{}', ?, ?, ?)`)
      .run('crash-run', id, project, JSON.stringify(scope), JSON.stringify([`remove:${canonicalPath(wt)}`]), JSON.stringify(report), Date.now())
    const resumed = await resumeInterruptedCleanups()
    expect(resumed[0]?.worktrees[0]).toMatchObject({ outcome: 'removed', prunedTurnRefs: 1, archivedReviewNotes: 0 })
    expect(git(project, 'for-each-ref', '--format=%(refname)', ref)).toBe('')
    expect(db.prepare('SELECT status FROM review_notes WHERE id = ?').get('note-1')).toEqual({ status: 'sent' })
    expect(await resumeInterruptedCleanups()).toEqual([])
  })

  it('preserves handoff evidence and feedback without accepting a task', async () => {
    const project = repo()
    const id = addSession(project, '')
    const wt = await worktree(project, id)
    const db = getRawSqlite()
    db.prepare('UPDATE sessions SET worktree_path = ? WHERE local_id = ?').run(wt, id)
    db.exec("CREATE TABLE review_notes (id TEXT PRIMARY KEY, worktree_path TEXT NOT NULL, status TEXT NOT NULL, body TEXT, snippet TEXT)")
    db.prepare('INSERT INTO review_notes VALUES (?, ?, ?, ?, ?)').run('evidence', canonicalPath(wt), 'reopened', 'Fix this', 'original code')
    db.prepare("INSERT INTO session_assignments (id, parent_session_id, worker_session_id, status, result, delivery, created_at) VALUES (?, ?, ?, 'completed', 'Worker checks', 'pending', ?)").run('worker-evidence', id, 'worker', Date.now())
    const handoff = { changes: 'Implementation', checks: 'Checks passed', unresolvedDecisions: 'Feedback open', nextAction: 'Review again' }
    const preview = await previewCleanup({ kind: 'session', id })
    expect(preview.evidence?.feedback[0]?.status).toBe('reopened')
    expect(preview.evidence?.workers[0]?.delivery).toBe('pending')
    const report = await executeCleanup({ kind: 'session', id }, { handoff })
    expect(report.status).toBe('completed')
    expect(report.planCompleted).toBeNull()
    expect(fs.existsSync(wt)).toBe(false)
    const saved = JSON.parse((db.prepare('SELECT report FROM cleanup_runs WHERE id = ?').get(report.runId) as { report: string }).report)
    expect(saved.handoff).toEqual(handoff)
    expect(saved.evidence.feedback[0]).toMatchObject({ status: 'reopened', body: 'Fix this', snippet: 'original code' })
    expect(saved.evidence.workers[0].result).toBe('Worker checks')
    expect(db.prepare('SELECT status FROM review_notes WHERE id = ?').get('evidence')).toEqual({ status: 'reopened' })
  })

  it('keeps a new worktree that reuses a removed path during recovery', async () => {
    const project = repo()
    const id = addSession(project, '')
    const wt = await worktree(project, id)
    getRawSqlite().prepare('UPDATE sessions SET worktree_path = ? WHERE local_id = ?').run(wt, id)
    const ref = `refs/agentkeeper/turns/${id}/1-start`
    git(project, 'update-ref', ref, 'HEAD')
    git(project, 'worktree', 'remove', wt)
    git(project, 'worktree', 'add', '-q', '-b', `replacement-${++sequence}`, wt, 'main')
    const scope = { kind: 'session' as const, id }
    const report = { runId: 'reused-run', scope, status: 'running', stoppedSessions: [], worktrees: [], planCompleted: null, startedAt: Date.now(), endedAt: null }
    getRawSqlite().prepare(`INSERT INTO cleanup_runs (id, scope_kind, scope_id, project_path, status, plan, options, journal, report, started_at)
      VALUES (?, 'session', ?, ?, 'running', ?, '{}', ?, ?, ?)`)
      .run('reused-run', id, project, JSON.stringify(scope), JSON.stringify([`remove:${canonicalPath(wt)}`]), JSON.stringify(report), Date.now())
    const resumed = await resumeInterruptedCleanups()
    expect(resumed[0]?.worktrees[0]).toMatchObject({ outcome: 'kept' })
    expect(fs.existsSync(wt)).toBe(true)
    expect(git(project, 'for-each-ref', '--format=%(refname)', ref)).toBe(ref)
  })

  it('offers cleanup for a matching merged PR and rejects later heads as merge evidence', async () => {
    const project = repo()
    const id = addSession(project, '')
    const wt = await worktree(project, id)
    getRawSqlite().prepare('UPDATE sessions SET worktree_path = ? WHERE local_id = ?').run(wt, id)
    const mergedHead = commit(wt, 'pr.txt')
    live.projects = [{ path: project, remotes: [{ repository: 'acme/repo' }] }]
    recordWorktree({ path: wt, projectPath: project, branch: path.basename(wt), baseRef: 'main', head: mergedHead, createdBySession: id, owned: true })
    // A provider event is offered by branch, but only its exact head is merge evidence.
    await onPullRequestMerged({ repo: 'acme/repo', number: 99, headBranch: path.basename(wt), baseBranch: 'main', headSha: mergedHead })
    commit(wt, 'later.txt')
    const preview = await previewCleanup({ kind: 'session', id })
    expect(preview.worktrees[0]?.merge).toBe('unmerged')
    expect(listCleanupOffers().some((offer) => offer.reference === 'acme/repo#99')).toBe(true)
  })
})
