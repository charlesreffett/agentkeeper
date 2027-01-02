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

describe('continuing a chat on another runtime', () => {
  it('copies unpushed commits and tracked edits without modifying either original checkout', async () => {
    const { recentProjectsStore, detectProjectRemotes } = await import('./store')
    const { workspaceHistory, workspaceBase, exportWorkspace, restoreWorkspace } = await import('./workspace-transfer')
    const dest = clone('destination')
    git(repo, 'remote', 'set-url', 'origin', 'https://example.org/team/demo.git')
    git(dest, 'remote', 'set-url', 'origin', 'https://example.org/team/demo.git')
    // Use the exact same initial commit even across a wall-clock second.
    git(dest, 'fetch', repo, 'HEAD')
    git(dest, 'reset', '--hard', 'FETCH_HEAD')
    for (const cwd of [repo, dest]) {
      recentProjectsStore.add({ path: cwd, name: 'demo', lastOpenedAt: Date.now(), remotes: (await detectProjectRemotes(cwd))! })
    }
    git(repo, 'config', 'diff.noprefix', 'true')
    git(repo, 'config', 'color.ui', 'always')
    const bytes = Buffer.from([0, 1, 2, 255])
    fs.writeFileSync(path.join(repo, 'binary'), Buffer.from([0, 1]))
    git(repo, 'add', 'binary')
    commit(repo, 'local changes')
    fs.writeFileSync(path.join(repo, 'binary'), Buffer.from([0, 1, 2]))
    git(repo, 'add', 'binary')
    fs.writeFileSync(path.join(repo, 'binary'), bytes)
    fs.writeFileSync(path.join(repo, '.gitignore'), 'ignored\n')
    fs.writeFileSync(path.join(repo, 'ignored'), 'excluded')
    fs.mkdirSync(path.join(repo, 'new folder'))
    fs.writeFileSync(path.join(repo, 'new folder', 'ünïcode \n"name".bin'), bytes)
    fs.writeFileSync(path.join(repo, 'run.sh'), '#!/bin/sh\r\n', { mode: 0o755 })
    fs.writeFileSync(path.join(repo, 'empty'), '')
    fs.symlinkSync('/etc/hosts', path.join(repo, 'link'))
    fs.writeFileSync(path.join(repo, 'huge'), Buffer.alloc(13 * 1024 * 1024))
    fs.writeFileSync(path.join(repo, 'left-out'), 'not chosen')
    fs.mkdirSync(path.join(repo, 'nested'))
    git(path.join(repo, 'nested'), 'init', '-q')
    commit(path.join(repo, 'nested'), 'another repository')
    fs.writeFileSync(path.join(dest, 'binary'), 'preserve me')
    commit(dest, 'destination divergence')
    const tip = git(dest, 'rev-parse', 'HEAD')
    const history = await workspaceHistory(repo)
    const base = await workspaceBase(dest, history)
    const snapshot = await exportWorkspace(repo, base)
    expect(snapshot).toMatchObject({ commits: 1, files: ['binary'] })
    const created = ['.gitignore', 'empty', 'link', 'new folder/ünïcode \n"name".bin', 'run.sh']
    expect(snapshot.newFiles.map((file) => file.path).sort()).toEqual([...created, 'huge', 'left-out'].sort())
    expect(snapshot.newFiles.find((file) => file.path === 'huge')).toEqual({ path: 'huge', size: 13 * 1024 * 1024 })
    snapshot.newFiles = snapshot.newFiles.filter((file) => file.path !== 'left-out')
    const escape = (name: string) => ({ path: 'x', size: 1, patch: Buffer.from(`diff --git a/${name} b/${name}\nnew file mode 100644\n--- /dev/null\n+++ b/${name}\n@@ -0,0 +1 @@\n+x\n`).toString('base64') })
    for (const name of ['../outside', '.git/hooks/post-checkout', 'link/inside']) {
      await expect(restoreWorkspace(dest, { ...snapshot, newFiles: [...snapshot.newFiles, escape(name)] })).rejects.toThrow()
    }
    await expect(restoreWorkspace(dest, { ...snapshot, repository: '0'.repeat(64) })).rejects.toThrow()
    await expect(restoreWorkspace(dest, { ...snapshot, patch: Buffer.from('bad patch').toString('base64') })).rejects.toThrow()
    expect(worktreeCount(dest)).toBe(1)
    const worktree = await restoreWorkspace(dest, snapshot)
    expect(worktree.head).toBe(git(repo, 'rev-parse', 'HEAD'))
    expect(fs.readFileSync(path.join(worktree.path, 'binary'))).toEqual(bytes)
    for (const name of ['ignored', 'huge', 'left-out', 'nested']) expect(fs.existsSync(path.join(worktree.path, name))).toBe(false)
    expect(git(worktree.path, 'ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean).sort()).toEqual(created)
    for (const name of created.filter((name) => name !== 'link')) expect(fs.readFileSync(path.join(worktree.path, name))).toEqual(fs.readFileSync(path.join(repo, name)))
    expect(fs.readlinkSync(path.join(worktree.path, 'link'))).toBe('/etc/hosts')
    expect(fs.statSync(path.join(worktree.path, 'run.sh')).mode & 0o111).toBeTruthy()
    expect(fs.readFileSync(path.join(dest, 'binary'), 'utf8')).toBe('preserve me')
    expect(git(dest, 'rev-parse', 'HEAD')).toBe(tip)
    for (const key of ['diff.noprefix', 'color.ui']) git(repo, 'config', '--unset', key)
    expect(git(repo, 'diff', '--cached', '--binary')).toBe(git(worktree.path, 'diff', '--cached', '--binary'))
    expect(git(repo, 'diff', '--binary')).toBe(git(worktree.path, 'diff', '--binary'))
    expect(git(dest, 'for-each-ref', 'refs/agentkeeper/transfers')).toBe('')
  })
  it('clones a missing project with this account, and leaves nothing behind when it fails', async () => {
    const { cloneProject } = await import('./project-clone')
    const { recentProjectsStore } = await import('./store')
    // Stands in for the other end: runs the command ssh was given, here.
    const ssh = path.join(root, 'ssh')
    fs.writeFileSync(ssh, `#!/bin/sh\ncd '${root}'\nfor last; do :; done\neval "$last"\n`, { mode: 0o755 })
    vi.stubEnv('GIT_SSH_COMMAND', ssh)
    vi.stubEnv('GIT_SSH_VARIANT', 'ssh')
    const parentDir = path.join(root, 'projects')
    fs.mkdirSync(parentDir)
    try {
      const url = 'git@example.org:repo-origin'
      const project = await cloneProject({ url, parentDir })
      expect(project).toMatchObject({ path: path.join(parentDir, 'repo-origin'), name: 'repo-origin', remotes: [{ name: 'origin', url }] })
      expect(recentProjectsStore.list().some((entry) => entry.path === project.path)).toBe(true)
      expect(git(project.path, 'log', '--format=%s')).toBe('initial')
      await expect(cloneProject({ url, parentDir })).rejects.toThrow('already exists')
      await expect(cloneProject({ url: 'git@example.org:missing', parentDir })).rejects.toThrow(/Could not clone[^]*missing/)
      for (const bad of ['ext::sh -c id', '--upload-pack=id', '/etc', 'file:///etc', 'ssh://-oProxyCommand=id/x', '-x@host:y', 'git@host:']) {
        await expect(cloneProject({ url: bad, parentDir })).rejects.toThrow('https:// or SSH')
      }
      expect(fs.readdirSync(parentDir)).toEqual(['repo-origin'])
    } finally { vi.unstubAllEnvs() }
  })
})
