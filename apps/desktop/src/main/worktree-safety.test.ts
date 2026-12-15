import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { WorktreeRecord } from '../shared/ipc-contract'
import { canonicalPath } from './canonical-path'
import { archiveTagFor, evaluateWorktree, type SafetyDeps, type WorkspaceUser } from './worktree-safety'

let tmp: string
let repo: string
let n = 0

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

function commit(cwd: string, file: string, content: string, message = file): string {
  fs.writeFileSync(path.join(cwd, file), content)
  git(cwd, 'add', file)
  git(cwd, 'commit', '-q', '-m', message)
  return git(cwd, 'rev-parse', 'HEAD')
}

function worktree(name: string): string {
  const wt = path.join(tmp, 'repo--worktrees', name)
  git(repo, 'worktree', 'add', '-q', '-b', name, wt, 'main')
  return wt
}

function record(wt: string, overrides: Partial<WorktreeRecord> = {}): WorktreeRecord {
  return {
    path: canonicalPath(wt),
    projectPath: canonicalPath(repo),
    branch: path.basename(wt),
    baseRef: 'main',
    head: null,
    createdBySession: 'session-a',
    createdAt: 1,
    owned: true,
    status: 'active',
    archivedTag: null,
    removedAt: null,
    ...overrides,
  }
}

function deps(records: WorktreeRecord[], users: WorkspaceUser[] = [], prMerged = false): SafetyDeps {
  return {
    getRecord: (p) => records.find((r) => r.path === canonicalPath(p)) ?? null,
    usersOf: () => users,
    pullRequestMerged: () => prMerged,
  }
}

/** A fresh worktree with one commit that main has fast-forwarded to. */
function mergedWorktree(): string {
  const name = `merged-${++n}`
  const wt = worktree(name)
  commit(wt, `${name}.txt`, name)
  git(repo, 'merge', '-q', '--ff-only', name)
  return wt
}

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-safety-'))
  repo = path.join(tmp, 'repo')
  fs.mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.email', 'test@example.com')
  git(repo, 'config', 'user.name', 'Test')
  git(repo, 'config', 'commit.gpgsign', 'false')
  fs.writeFileSync(path.join(repo, '.gitignore'), 'ignored.log\n')
  git(repo, 'add', '.gitignore')
  commit(repo, 'README.md', 'hello')
})

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('evaluateWorktree', () => {
  it('is safe for an owned, clean worktree merged into its base', async () => {
    const wt = mergedWorktree()
    const result = await evaluateWorktree(wt, deps([record(wt)]))
    expect(result.reasons).toEqual([])
    expect(result.safe).toBe(true)
    expect(result.merge).toBe('merged')
  })

  it('refuses the main checkout', async () => {
    const result = await evaluateWorktree(repo, deps([record(repo)]))
    expect(result.safe).toBe(false)
    expect(result.reasons.map((r) => r.code)).toContain('main-checkout')
  })

  it('refuses the main checkout even without a registry row', async () => {
    const result = await evaluateWorktree(repo, deps([]))
    expect(result.reasons.map((r) => r.code)).toEqual(expect.arrayContaining(['main-checkout', 'not-owned']))
  })

  it('refuses worktrees AgentKeeper did not create', async () => {
    const wt = mergedWorktree()
    expect((await evaluateWorktree(wt, deps([]))).reasons.map((r) => r.code)).toEqual(['not-owned'])
    expect((await evaluateWorktree(wt, deps([record(wt, { owned: false })]))).reasons.map((r) => r.code)).toEqual(['not-owned'])
  })

  it('refuses a row already marked removed', async () => {
    const wt = mergedWorktree()
    const result = await evaluateWorktree(wt, deps([record(wt, { status: 'removed' })]))
    expect(result.reasons.map((r) => r.code)).toEqual(['already-removed'])
  })

  it('refuses uncommitted changes, staged or not', async () => {
    const wt = mergedWorktree()
    fs.appendFileSync(path.join(wt, 'README.md'), 'edit')
    const result = await evaluateWorktree(wt, deps([record(wt)]))
    expect(result.reasons).toEqual([{ code: 'uncommitted-changes', count: 1 }])
  })

  it('refuses untracked files but ignores ignored ones', async () => {
    const wt = mergedWorktree()
    fs.writeFileSync(path.join(wt, 'ignored.log'), 'noise')
    expect((await evaluateWorktree(wt, deps([record(wt)]))).safe).toBe(true)
    fs.mkdirSync(path.join(wt, 'new'))
    fs.writeFileSync(path.join(wt, 'new', 'a.txt'), 'a')
    fs.writeFileSync(path.join(wt, 'new', 'b.txt'), 'b')
    const result = await evaluateWorktree(wt, deps([record(wt)]))
    expect(result.reasons).toEqual([{ code: 'untracked-files', count: 2 }])
  })

  it('refuses unmerged work unless it will be archived', async () => {
    const name = `unmerged-${++n}`
    const wt = worktree(name)
    commit(wt, 'work.txt', 'work')
    const blocked = await evaluateWorktree(wt, deps([record(wt)]))
    expect(blocked.reasons).toEqual([{ code: 'unmerged', base: 'main' }])
    expect(blocked.archiveTag).toBe(`archive/${name}`)

    const archiving = await evaluateWorktree(wt, deps([record(wt)]), { archiveUnmerged: true })
    expect(archiving.safe).toBe(true)
    expect(archiving.merge).toBe('unmerged')
    expect(archiving.archiveTag).toBe(`archive/${name}`)
  })

  it('accepts unmerged work whose archive tag points at HEAD', async () => {
    const name = `archived-${++n}`
    const wt = worktree(name)
    commit(wt, 'work.txt', 'work')
    git(repo, 'tag', archiveTagFor(name, null), name)
    const result = await evaluateWorktree(wt, deps([record(wt)]))
    expect(result.merge).toBe('archived')
    expect(result.safe).toBe(true)

    // A commit after archiving is unarchived work again.
    commit(wt, 'more.txt', 'more')
    expect((await evaluateWorktree(wt, deps([record(wt)]))).merge).toBe('unmerged')
  })

  it('detects squash merges', async () => {
    const name = `squash-${++n}`
    const wt = worktree(name)
    commit(wt, 'a.txt', 'a')
    commit(wt, 'b.txt', 'b')
    git(repo, 'merge', '-q', '--squash', name)
    git(repo, 'commit', '-q', '-m', 'squashed')
    const result = await evaluateWorktree(wt, deps([record(wt)]))
    expect(result.merge).toBe('squash-merged')
    expect(result.safe).toBe(true)
  })

  it('accepts a merged pull request reported by the provider', async () => {
    const name = `pr-${++n}`
    const wt = worktree(name)
    commit(wt, 'pr.txt', 'pr')
    const result = await evaluateWorktree(wt, deps([record(wt)], [], true))
    expect(result.merge).toBe('pr-merged')
    expect(result.safe).toBe(true)
  })

  it('falls back to the default branch when the base is unknown', async () => {
    const wt = mergedWorktree()
    const result = await evaluateWorktree(wt, deps([record(wt, { baseRef: null })]))
    expect(result.merge).toBe('merged')
    expect(result.base).toBe('main')
  })

  describe('workspace users', () => {
    const cases: Array<[WorkspaceUser, string]> = [
      [{ kind: 'live-session', id: 'agent-1', sessionLocalId: 'session-b' }, 'live-session'],
      [{ kind: 'parked-session', id: 'agent-2', sessionLocalId: 'session-b' }, 'parked-session'],
      [{ kind: 'agency-runtime', id: 'agency-1', sessionLocalId: 'agency-1' }, 'agency-runtime'],
      [{ kind: 'running-action', id: 'run-1', sessionLocalId: null, actionKind: 'task' }, 'running-action'],
      [{ kind: 'pending-approval', id: 'approval-1', sessionLocalId: 'session-b' }, 'pending-approval'],
    ]
    for (const [user, code] of cases) {
      it(`refuses while a ${code} uses the folder`, async () => {
        const wt = mergedWorktree()
        const result = await evaluateWorktree(wt, deps([record(wt)], [user]))
        expect(result.safe).toBe(false)
        expect(result.reasons).toEqual([expect.objectContaining({ code, id: user.id })])
      })
    }

    it('discounts users belonging to sessions the cleanup stops', async () => {
      const wt = mergedWorktree()
      const users: WorkspaceUser[] = [
        { kind: 'live-session', id: 'agent-a', sessionLocalId: 'session-a' },
        { kind: 'pending-approval', id: 'approval-a', sessionLocalId: 'session-a' },
      ]
      const result = await evaluateWorktree(wt, deps([record(wt)], users), { stoppingSessions: new Set(['session-a']) })
      expect(result.safe).toBe(true)
    })

    it('keeps a worktree shared with a second live session', async () => {
      const wt = mergedWorktree()
      const users: WorkspaceUser[] = [
        { kind: 'live-session', id: 'agent-a', sessionLocalId: 'session-a' },
        { kind: 'live-session', id: 'agent-b', sessionLocalId: 'session-b' },
      ]
      const result = await evaluateWorktree(wt, deps([record(wt)], users), { stoppingSessions: new Set(['session-a']) })
      expect(result.safe).toBe(false)
      expect(result.reasons).toEqual([{ code: 'live-session', id: 'agent-b', sessionLocalId: 'session-b' }])
    })

    it('lets cleanup stop dev servers but waits for tasks', async () => {
      const wt = mergedWorktree()
      const server: WorkspaceUser = { kind: 'running-action', id: 'run-s', sessionLocalId: null, actionKind: 'server' }
      const task: WorkspaceUser = { kind: 'running-action', id: 'run-t', sessionLocalId: null, actionKind: 'task' }
      expect((await evaluateWorktree(wt, deps([record(wt)], [server]))).safe).toBe(false)
      expect((await evaluateWorktree(wt, deps([record(wt)], [server]), { stopsServers: true })).safe).toBe(true)
      expect((await evaluateWorktree(wt, deps([record(wt)], [task]), { stopsServers: true })).reasons.map((r) => r.id)).toEqual(['run-t'])
    })
  })

  it('reports every failing check at once', async () => {
    const name = `many-${++n}`
    const wt = worktree(name)
    commit(wt, 'work.txt', 'work')
    fs.writeFileSync(path.join(wt, 'scratch.txt'), 'x')
    const result = await evaluateWorktree(wt, deps(
      [record(wt, { owned: false })],
      [{ kind: 'live-session', id: 'agent-b', sessionLocalId: 'session-b' }],
    ))
    expect(result.reasons.map((r) => r.code)).toEqual(['not-owned', 'untracked-files', 'unmerged', 'live-session'])
  })
})
