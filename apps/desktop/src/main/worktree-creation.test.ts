import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const hooks = vi.hoisted(() => ({ created: async () => ({ outcome: 'none' }) }))
vi.mock('./project-actions', () => ({
  releasePortOffset: () => {},
  runWorktreeCreatedHooks: () => hooks.created(),
  runWorktreeRemovingHooks: async () => ({ outcome: 'none' }),
}))

import { getRawSqlite, initDb } from './db/index'
import { inRepositoryQueue, isGitLockError } from './git-repository-queue'
import { createWorktree, getWorktreeRecord, listWorktreeRecords, removeWorktree, worktreesRoot } from './worktrees'
import { listBranches } from './git'

vi.setConfig({ testTimeout: 20_000 })

const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-worktree-creation-db-'))
let root: string
let repo: string

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function commit(cwd: string, message: string): void {
  git(cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-q', '-m', message)
}

/** A clone, so `origin/main` exists and new branches write their upstream to the config. */
function clone(name: string): string {
  const origin = path.join(root, `${name}-origin`)
  fs.mkdirSync(origin)
  git(origin, 'init', '-q', '-b', 'main')
  commit(origin, 'initial')
  git(root, 'clone', '-q', origin, name)
  return path.join(root, name)
}

const branches = (cwd = repo) => git(cwd, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').sort()
const worktreeCount = (cwd = repo) => git(cwd, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')).length
const configLock = () => path.join(repo, '.git', 'config.lock')
const create = (branchRequest: string, cwd = repo) => createWorktree(cwd, { baseRef: 'origin/main', branchRequest })

function failingCheckoutHook(script: string): void {
  fs.writeFileSync(path.join(repo, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\n${script}\nexit 1\n`, { mode: 0o755 })
}

beforeAll(() => initDb(dbDir, 'test'))
afterAll(() => {
  getRawSqlite().close()
  fs.rmSync(dbDir, { recursive: true, force: true })
})
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-worktree-creation-'))
  repo = clone('repo')
})
afterEach(() => {
  hooks.created = async () => ({ outcome: 'none' })
  fs.rmSync(root, { recursive: true, force: true })
})

describe('concurrent worktree operations', () => {
  it('creates ten worktrees at once, from the main checkout and a linked one', async () => {
    const linked = path.join(root, 'linked')
    git(repo, 'worktree', 'add', '-q', '--detach', linked)
    const created = await Promise.all(Array.from({ length: 10 }, (_, i) => create(`agentkeeper/delegate-${i}`, i % 2 ? linked : repo)))
    expect(new Set(created.map((wt) => wt.path)).size).toBe(10)
    for (const wt of created) {
      expect(git(wt.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(wt.branch)
      expect(getWorktreeRecord(wt.path)).toMatchObject({ status: 'active', branch: wt.branch, baseRef: 'origin/main' })
    }
    expect(branches()).toHaveLength(11)
    expect(worktreeCount()).toBe(12)
  })

  it('gives requests for the same name different branches', async () => {
    const created = await Promise.all(Array.from({ length: 8 }, () => create('same')))
    expect(created.map((wt) => wt.branch).sort()).toEqual(['same', ...[2, 3, 4, 5, 6, 7, 8].map((n) => `same-${n}`)])
  })

  it('removes and creates at the same time', async () => {
    const old = await Promise.all(Array.from({ length: 4 }, (_, i) => create(`old-${i}`)))
    await Promise.all([
      ...old.map((wt) => removeWorktree(repo, wt.path)),
      ...Array.from({ length: 8 }, (_, i) => create(`new-${i}`)),
    ])
    expect(worktreeCount()).toBe(9)
  })

  it('continues after a failure in the same repository', async () => {
    const results = await Promise.allSettled([create('before'), create('bad..name'), create('after')])
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected', 'fulfilled'])
    expect(branches()).toEqual(['after', 'before', 'main'])
    expect(fs.readdirSync(worktreesRoot(repo)).sort()).toEqual(['after', 'before'])
  })

  it('does not hold up another repository or wait for setup actions', async () => {
    const other = clone('other')
    let release = () => {}
    const held = inRepositoryQueue(repo, () => new Promise<void>((resolve) => { release = resolve }))
    await create('elsewhere', other)
    release()
    await held

    let finishSetup = () => {}
    let setupStarted = () => {}
    const started = new Promise<void>((resolve) => { setupStarted = resolve })
    hooks.created = () => {
      setupStarted()
      return new Promise((resolve) => { finishSetup = () => resolve({ outcome: 'none' }) })
    }
    const slow = create('slow-setup')
    await started
    await createWorktree(repo, { branchRequest: 'meanwhile', skipSetup: true })
    finishSetup()
    await slow
  })
})

describe('locks held by another process', () => {
  it('waits for the lock to be released', async () => {
    fs.writeFileSync(configLock(), '')
    const release = setTimeout(() => fs.unlinkSync(configLock()), 400)
    try {
      const created = await Promise.all(Array.from({ length: 8 }, (_, i) => create(`waited-${i}`)))
      expect(created.map((wt) => wt.branch)).toEqual(Array.from({ length: 8 }, (_, i) => `waited-${i}`))
    } finally {
      clearTimeout(release)
    }
  })

  it('gives up on a lock that stays, keeps the lock file, and leaves nothing behind', async () => {
    fs.writeFileSync(configLock(), 'held elsewhere')
    await expect(create('blocked')).rejects.toThrow('could not lock config file')
    expect(fs.readFileSync(configLock(), 'utf8')).toBe('held elsewhere')
    expect(branches()).toEqual(['main'])
    expect(worktreeCount()).toBe(1)
    expect(fs.existsSync(path.join(worktreesRoot(repo), 'blocked'))).toBe(false)

    fs.unlinkSync(configLock())
    expect((await create('blocked')).branch).toBe('blocked')
  }, 15_000)

  it('recognizes only locks that are held', () => {
    expect(isGitLockError({ stderr: 'error: could not lock config file .git/config: File exists' })).toBe(true)
    expect(isGitLockError({ stderr: "fatal: Unable to create '/r/.git/packed-refs.lock': File exists." })).toBe(true)
    expect(isGitLockError({ stderr: 'error: could not lock config file .git/config: Permission denied' })).toBe(false)
    expect(isGitLockError({ stderr: "fatal: cannot lock ref 'refs/heads/a': reference already exists" })).toBe(false)
  })
})

describe('cleanup after a failure', () => {
  it('removes the partial worktree, branch, and branch config it created', async () => {
    failingCheckoutHook(':')
    await expect(create('partial')).rejects.toThrow()
    expect(branches()).toEqual(['main'])
    expect(worktreeCount()).toBe(1)
    expect(fs.existsSync(path.join(worktreesRoot(repo), 'partial'))).toBe(false)
    expect(git(repo, 'config', '--local', '--list')).not.toContain('branch.partial.')
    expect(listWorktreeRecords(repo)).toEqual([])
  })

  it('keeps a branch that received a commit', async () => {
    failingCheckoutHook('git -c user.name=Test -c user.email=test@example.com commit --allow-empty -q -m work')
    await expect(create('committed')).rejects.toThrow()
    expect(worktreeCount()).toBe(1)
    expect(git(repo, 'log', '-1', '--format=%s', 'committed')).toBe('work')
  })

  it('keeps branches and folders that already existed', async () => {
    git(repo, 'branch', '--no-track', 'taken', 'origin/main')
    git(repo, 'config', 'branch.taken-3.description', 'mine')
    const folder = path.join(worktreesRoot(repo), 'taken-2')
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, 'notes.txt'), 'mine')
    failingCheckoutHook(':')

    await expect(create('taken')).rejects.toThrow()
    expect(branches()).toEqual(['main', 'taken'])
    expect(fs.readFileSync(path.join(folder, 'notes.txt'), 'utf8')).toBe('mine')
    expect(git(repo, 'config', 'branch.taken-3.description')).toBe('mine')
    expect(fs.readdirSync(worktreesRoot(repo))).toEqual(['taken-2'])
  })
})

describe('upstream', () => {
  it('still tracks a remote base, for pull and ahead/behind counts', async () => {
    const wt = await create('tracked')
    commit(wt.path, 'local')
    expect((await listBranches(repo)).find((branch) => branch.name === 'tracked')).toMatchObject({ upstream: 'origin/main', ahead: 1, behind: 0 })
  })

  it('follows branch.autoSetupMerge and leaves other bases untracked', async () => {
    const local = await createWorktree(repo, { branchRequest: 'from-head' })
    git(repo, 'config', 'branch.autoSetupMerge', 'false')
    const off = await create('tracking-off')
    const listed = await listBranches(repo)
    for (const { branch } of [local, off]) expect(listed.find((entry) => entry.name === branch)?.upstream).toBeNull()
  })
})
