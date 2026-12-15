import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { snapshot, turnRef } from './turn-snapshots'

const dirs: string[] = []
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim()
function repo() {
  const cwd = mkdtempSync(join(tmpdir(), 'turn-test-')); dirs.push(cwd)
  git(cwd, 'init'); git(cwd, 'config', 'user.name', 'Test'); git(cwd, 'config', 'user.email', 'test@example.com')
  writeFileSync(join(cwd, 'tracked'), 'original\n'); writeFileSync(join(cwd, '.gitignore'), 'ignored\n')
  git(cwd, 'add', '.'); git(cwd, 'commit', '-m', 'initial')
  return cwd
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
describe('turn snapshots', () => {
  it('captures staged, unstaged, untracked and deleted files without changing index, HEAD or stash', async () => {
    const cwd = repo()
    const head = git(cwd, 'rev-parse', 'HEAD')
    writeFileSync(join(cwd, 'tracked'), 'staged\n'); git(cwd, 'add', 'tracked')
    writeFileSync(join(cwd, 'tracked'), 'unstaged\n')
    writeFileSync(join(cwd, 'new file'), 'new\n'); writeFileSync(join(cwd, 'ignored'), 'secret\n')
    const index = readFileSync(join(cwd, '.git/index'))
    const status = git(cwd, 'status', '--porcelain=v1')
    const start = await snapshot(cwd, turnRef('agent', 1, 'start'))
    expect(start.reason).toBeNull()
    expect(readFileSync(join(cwd, '.git/index'))).toEqual(index)
    expect(git(cwd, 'status', '--porcelain=v1')).toBe(status)
    expect(git(cwd, 'rev-parse', 'HEAD')).toBe(head)
    expect(git(cwd, 'stash', 'list')).toBe('')
    expect(git(cwd, 'show', `${start.commit}:tracked`)).toBe('unstaged')
    expect(git(cwd, 'ls-tree', '--name-only', start.commit!)).not.toContain('ignored')
    rmSync(join(cwd, 'tracked'))
    const end = await snapshot(cwd, turnRef('agent', 1, 'end'))
    expect(git(cwd, 'diff', '--name-status', start.commit!, end.commit!)).toBe('D\ttracked')
  })
  it('sees a same-size edit made right after the index was written', async () => {
    const cwd = repo()
    for (let i = 0; i < 5; i++) {
      writeFileSync(join(cwd, 'tracked'), `value ${i}\n`); git(cwd, 'add', 'tracked')
      writeFileSync(join(cwd, 'tracked'), `VALUE ${i}\n`)
      expect(git(cwd, 'show', `${(await snapshot(cwd)).commit}:tracked`)).toBe(`VALUE ${i}`)
    }
  })
  it('keeps files outside a sparse checkout', async () => {
    const cwd = repo()
    mkdirSync(join(cwd, 'kept')); mkdirSync(join(cwd, 'hidden'))
    writeFileSync(join(cwd, 'kept/a'), 'a'); writeFileSync(join(cwd, 'hidden/b'), 'b')
    git(cwd, 'add', '.'); git(cwd, 'commit', '-m', 'folders')
    git(cwd, 'sparse-checkout', 'set', 'kept')
    expect(git(cwd, 'diff', '--name-only', 'HEAD', (await snapshot(cwd)).commit!)).toBe('')
  })
  it('records why oversized untracked content is skipped', async () => {
    const cwd = repo(); writeFileSync(join(cwd, 'big'), '123456')
    expect(await snapshot(cwd, undefined, 5)).toEqual({ commit: null, reason: 'Untracked files exceed the 0 MB snapshot limit.' })
  })
  it('skips non-git directories and supports unborn repositories', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'turn-empty-')); dirs.push(cwd)
    expect((await snapshot(cwd)).reason).toBe('Not a Git project.')
    git(cwd, 'init'); writeFileSync(join(cwd, 'new'), 'first')
    expect((await snapshot(cwd)).commit).toMatch(/^[a-f0-9]{40}$/)
  })
})

it('persists turn metadata and labels overlapping writers', async () => {
  const { initDb, getDb } = await import('./db')
  const { sessions, agents, turnSnapshots } = await import('./db/schema')
  const { beginTurn, endTurn } = await import('./turn-snapshots')
  const cwd = repo()
  const database = mkdtempSync(join(tmpdir(), 'turn-db-')); dirs.push(database)
  await initDb(database)
  getDb().insert(sessions).values({ localId: 'session', startedAt: 1, lastActivityAt: 1 }).run()
  for (const localId of ['one', 'two']) getDb().insert(agents).values({ localId, sessionLocalId: 'session', startedAt: 1, lastActivityAt: 1 }).run()
  await beginTurn('one', cwd)
  await beginTurn('two', cwd)
  await endTurn('two')
  await endTurn('one')
  const rows = getDb().select().from(turnSnapshots).all()
  expect(rows).toHaveLength(2)
  for (const row of rows) {
    expect(row.otherWritersDetected).toBe(true)
    expect(row.startRef).toBeTruthy()
    expect(row.endRef).toBeTruthy()
    expect(row.endedAt).toBeGreaterThanOrEqual(row.startedAt)
  }
})

it('reverts and undoes a turn without touching the real index; conflicts are atomic', async () => {
  const { initDb, getDb } = await import('./db')
  const { sessions, agents } = await import('./db/schema')
  const { beginTurn, endTurn, revertTurn, takeRevertNotice } = await import('./turn-snapshots')
  const cwd = repo()
  const database = mkdtempSync(join(tmpdir(), 'revert-db-')); dirs.push(database)
  await initDb(database)
  getDb().insert(sessions).values({ localId: 'revert-session', startedAt: 1, lastActivityAt: 1 }).run()
  getDb().insert(agents).values({ localId: 'reverter', sessionLocalId: 'revert-session', startedAt: 1, lastActivityAt: 1 }).run()
  await beginTurn('reverter', cwd)
  await expect(revertTurn(cwd, 'reverter', 1)).rejects.toThrow('An agent is working')
  writeFileSync(join(cwd, 'tracked'), 'turn change\n')
  await endTurn('reverter')
  const index = readFileSync(join(cwd, '.git/index'))
  const result = await revertTurn(cwd, 'reverter', 1)
  expect(readFileSync(join(cwd, 'tracked'), 'utf8')).toBe('original\n')
  expect(readFileSync(join(cwd, '.git/index'))).toEqual(index)
  expect(takeRevertNotice('reverter')).toContain('Turn 1 was reverted by the user')
  await revertTurn(cwd, 'reverter', result.undoTurn)
  expect(takeRevertNotice('reverter')).toContain('undid the revert of turn 1')
  expect(readFileSync(join(cwd, 'tracked'), 'utf8')).toBe('turn change\n')
  writeFileSync(join(cwd, 'tracked'), 'conflicting change\n')
  await expect(revertTurn(cwd, 'reverter', 1)).rejects.toThrow('conflicts')
  expect(readFileSync(join(cwd, 'tracked'), 'utf8')).toBe('conflicting change\n')
  expect(readFileSync(join(cwd, '.git/index'))).toEqual(index)
})

it('prunes selected agent refs and metadata without removing another agent snapshots', async () => {
  const { initDb, getDb } = await import('./db')
  const { sessions, agents, turnSnapshots } = await import('./db/schema')
  const { beginTurn, endTurn, pruneTurnRefs } = await import('./turn-snapshots')
  const cwd = repo()
  const database = mkdtempSync(join(tmpdir(), 'prune-db-')); dirs.push(database)
  await initDb(database)
  getDb().insert(sessions).values({ localId: 'prune-session', projectPath: cwd, startedAt: 1, lastActivityAt: 1 }).run()
  for (const localId of ['prune-one', 'prune-two']) {
    getDb().insert(agents).values({ localId, sessionLocalId: 'prune-session', startedAt: 1, lastActivityAt: 1 }).run()
    await beginTurn(localId, cwd); await endTurn(localId)
  }
  expect(await pruneTurnRefs({ agentLocalId: 'prune-one' })).toBe(2)
  expect(git(cwd, 'for-each-ref', '--format=%(refname)', 'refs/agentkeeper/turns')).not.toContain('prune-one')
  expect(getDb().select().from(turnSnapshots).all().map(row => row.agentLocalId)).toEqual(['prune-two'])
})

it('reverts non-UTF-8 files from a subfolder project despite custom diff settings', async () => {
  const { initDb, getDb } = await import('./db')
  const { sessions, agents } = await import('./db/schema')
  const { beginTurn, endTurn, revertTurn, pruneSessionTurnRefs } = await import('./turn-snapshots')
  const { getDiff } = await import('./diff-service')
  const cwd = repo()
  git(cwd, 'config', 'diff.noprefix', 'true'); git(cwd, 'config', 'color.ui', 'always'); git(cwd, 'config', 'diff.suppressBlankEmpty', 'true')
  const project = join(cwd, 'app'); mkdirSync(project)
  const before = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a, 0x0a, 0x78, 0x0a])
  writeFileSync(join(project, 'latin1.txt'), before)
  const database = mkdtempSync(join(tmpdir(), 'subfolder-db-')); dirs.push(database)
  await initDb(database)
  for (const id of ['sub', 'other']) {
    getDb().insert(sessions).values({ localId: `${id}-session`, projectPath: project, startedAt: 1, lastActivityAt: 1 }).run()
    getDb().insert(agents).values({ localId: id, sessionLocalId: `${id}-session`, startedAt: 1, lastActivityAt: 1 }).run()
  }
  await beginTurn('sub', project)
  writeFileSync(join(project, 'latin1.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe8, 0x0a, 0x0a, 0x79, 0x0a]))
  writeFileSync(join(cwd, 'tracked'), 'outside the project folder\n')
  await endTurn('sub')
  const diff = await getDiff(project, { kind: 'turn', agent: 'sub', turn: 1 })
  expect(diff.files.map(file => file.file)).toEqual(['app/latin1.txt', 'tracked'])
  expect(diff.files[0]!.hunks[0]!.lines.map(line => line.kind)).toEqual(['delete', 'add', 'context', 'delete', 'add'])
  await revertTurn(project, 'sub', 1)
  expect(readFileSync(join(project, 'latin1.txt'))).toEqual(before)
  expect(readFileSync(join(cwd, 'tracked'), 'utf8')).toBe('original\n')
  await beginTurn('other', cwd)
  await expect(revertTurn(project, 'sub', 1)).rejects.toThrow('An agent is working')
  await pruneSessionTurnRefs('sub-session')
  expect(git(cwd, 'for-each-ref', '--format=%(refname)', 'refs/agentkeeper/turns/sub')).toBe('')
  await endTurn('other')
})
