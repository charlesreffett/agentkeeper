import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectRemote } from '../shared/ipc-contract'
import { getDb, initDb } from './db/index'
import { projects } from './db/schema'
import { refreshProjectRemotes, refreshProjectRemotesSoon } from './project-remotes'
import { subscribe } from './runtime/events'
import { detectProjectRemotes, recentProjectsStore, withoutCredentials } from './store'

let dir: string
beforeEach(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ak-remotes-'))) })
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

function repository(name: string, remotes: Record<string, string> = {}) {
  const folder = path.join(dir, name)
  fs.mkdirSync(folder, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-C', folder, ...args])
  git('init', '-q')
  for (const [remote, url] of Object.entries(remotes)) git('remote', 'add', remote, url)
  return { folder, git }
}

describe('reading remotes', () => {
  it('records remotes on any host, without the credentials in their URLs', async () => {
    const { folder } = repository('app', { origin: 'https://bot:secret@git.example.com/team/sub/app.git', mirror: 'https://github.com/team/app.git' })
    expect(await detectProjectRemotes(folder)).toEqual([
      { name: 'mirror', url: 'https://github.com/team/app.git', provider: 'github', repository: 'team/app' },
      { name: 'origin', url: 'https://git.example.com/team/sub/app.git' },
    ])
  })

  it.each([
    ['git@github.com:team/app.git', 'git@github.com:team/app.git'],
    ['https://git.example.com:8443/a/b.git', 'https://git.example.com:8443/a/b.git'],
    ['https://token@git.example.com/a/b', 'https://git.example.com/a/b'],
    ['https://bot:p@ss#w%rd@git.example.com/a/b', 'https://git.example.com/a/b'],
    ['https://git.example.com/a/b.git?private_token=secret', 'https://git.example.com/a/b.git'],
    ['https://git.example.com?private_token=secret', 'https://git.example.com'],
    ['ssh://git:secret@git.example.com:2222/a/b.git', 'ssh://git@git.example.com:2222/a/b.git'],
    ['helper::https://bot:secret@git.example.com/a', 'helper::https://git.example.com/a'],
    ['/srv/git/a@b.git', '/srv/git/a@b.git'],
  ])('saves %s as %s', (url, saved) => { expect(withoutCredentials(url)).toBe(saved) })

  it('tells a repository without remotes from a folder it cannot read', async () => {
    expect(await detectProjectRemotes(repository('empty').folder)).toEqual([])
    expect(await detectProjectRemotes(path.join(dir, 'missing'))).toBeNull()
  })
})

describe('refreshing saved remotes', () => {
  const EXAMPLE: ProjectRemote = { name: 'origin', url: 'https://git.example.com/team/app.git' }
  let changes: number
  let unsubscribe: () => void
  beforeEach(async () => {
    fs.mkdirSync(path.join(dir, 'db'))
    await initDb(path.join(dir, 'db'), 'test')
    getDb().delete(projects).run()
    changes = 0
    unsubscribe = subscribe((event) => { if (event.topic === 'projects.changed') changes++ })
  })
  afterEach(() => unsubscribe())

  const save = (folder: string, remotes: ProjectRemote[] = []) => recentProjectsStore.add({ path: folder, name: 'app', remotes, lastOpenedAt: 1 })
  const saved = (folder: string) => recentProjectsStore.savedRemotes().find((project) => project.path === folder)!

  it('fills in missing remotes and follows changed and removed ones', async () => {
    const { folder, git } = repository('app', { origin: EXAMPLE.url })
    save(folder)
    await refreshProjectRemotes()
    expect(recentProjectsStore.list()).toMatchObject([{ path: folder, lastOpenedAt: 1, remotes: [EXAMPLE] }])
    expect(changes).toBe(1)
    await refreshProjectRemotes()
    expect(changes).toBe(1)
    git('remote', 'set-url', 'origin', 'https://git.example.com/team/renamed.git')
    await refreshProjectRemotes()
    expect(saved(folder).remotes).toEqual([{ name: 'origin', url: 'https://git.example.com/team/renamed.git' }])
    git('remote', 'remove', 'origin')
    await refreshProjectRemotes()
    expect(saved(folder).remotes).toEqual([])
    expect(changes).toBe(3)
  })

  it('follows the repository around a project that is one of its folders', async () => {
    const { folder, git } = repository('mono', { origin: 'https://git.example.com/team/mono.git' })
    const inner = path.join(folder, 'packages/app')
    fs.mkdirSync(inner, { recursive: true })
    fs.writeFileSync(path.join(inner, 'index.ts'), '')
    git('add', '.')
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'init')
    save(inner, [EXAMPLE])
    await refreshProjectRemotes()
    expect(saved(inner).remotes).toEqual([{ name: 'origin', url: 'https://git.example.com/team/mono.git' }])
  })

  it('keeps what is saved when the folder or its repository is gone or unreadable', async () => {
    // The folder that holds the projects is a repository of its own.
    repository('.', { origin: 'https://git.example.com/me/dotfiles.git' })
    const missing = path.join(dir, 'missing')
    const unmounted = path.join(dir, 'unmounted')
    fs.mkdirSync(unmounted)
    const broken = repository('broken', { origin: 'https://git.example.com/other.git' }).folder
    fs.writeFileSync(path.join(broken, '.git/config'), '[remote "origin"\n')
    for (const folder of [missing, unmounted, broken]) save(folder, [EXAMPLE])
    await refreshProjectRemotes()
    for (const folder of [missing, unmounted, broken]) expect(saved(folder).remotes).toEqual([EXAMPLE])
    expect(changes).toBe(0)
  })

  it('removes credentials that were saved earlier, even when the folder is missing', async () => {
    const { folder } = repository('app', { origin: 'https://bot:secret@git.example.com/team/app.git' })
    const missing = path.join(dir, 'missing')
    for (const project of [folder, missing]) save(project, [{ name: 'origin', url: 'https://bot:secret@git.example.com/team/app.git' }])
    await refreshProjectRemotes()
    for (const project of [folder, missing]) expect(saved(project).saved).toBe(JSON.stringify([EXAMPLE]))
    // Clients never saw them, so nothing changed for clients.
    expect(changes).toBe(0)
  })

  it('does not overwrite a project that changed while it was read', () => {
    save(path.join(dir, 'app'), [EXAMPLE])
    const { path: folder, saved: old } = recentProjectsStore.savedRemotes()[0]!
    save(folder, [{ name: 'origin', url: 'https://git.example.com/newer.git' }])
    expect(recentProjectsStore.replaceRemotes(folder, old, [])).toBe(false)
    expect(saved(folder).remotes).toHaveLength(1)
  })

  it('runs after the caller got its list, and at most every 30 seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      const { folder, git } = repository('app', { origin: EXAMPLE.url })
      save(folder)
      refreshProjectRemotesSoon()
      expect(saved(folder).remotes).toEqual([])
      vi.advanceTimersByTime(1)
      await settled(() => changes === 1)
      expect(saved(folder).remotes).toEqual([EXAMPLE])

      // A change right after a refresh is picked up once the pause is over.
      git('remote', 'remove', 'origin')
      const reads = vi.spyOn(recentProjectsStore, 'savedRemotes')
      refreshProjectRemotesSoon()
      refreshProjectRemotesSoon()
      vi.advanceTimersByTime(29_000)
      expect(reads).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1_000)
      expect(reads).toHaveBeenCalledTimes(1)
      reads.mockRestore()
      await settled(() => changes === 2)
      expect(saved(folder).remotes).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })
})

/** Git runs for real while the clock is faked. */
async function settled(done: () => boolean) {
  for (const deadline = Date.now() + 5_000; !done() && Date.now() < deadline;) await new Promise((resolve) => setImmediate(resolve))
  expect(done()).toBe(true)
}
