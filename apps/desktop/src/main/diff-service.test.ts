import { afterEach, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getDiff, listCommits, parseHunks } from './diff-service'
const dirs: string[] = []
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim()
function repo() {
  const cwd = mkdtempSync(join(tmpdir(), 'diff-test-')); dirs.push(cwd)
  git(cwd, 'init', '-b', 'main'); git(cwd, 'config', 'user.name', 'Test'); git(cwd, 'config', 'user.email', 'test@example.com')
  writeFileSync(join(cwd, 'file'), 'original\n'); git(cwd, 'add', '.'); git(cwd, 'commit', '-m', 'initial')
  return cwd
}
afterEach(() => { for (const cwd of dirs.splice(0)) rmSync(cwd, { recursive: true, force: true }) })
it('includes unstaged and untracked changes, binary flags and exact line numbers', async () => {
  const cwd = repo()
  writeFileSync(join(cwd, 'file'), 'changed\n'); writeFileSync(join(cwd, 'new\tfile'), 'new\n'); writeFileSync(join(cwd, 'binary'), Buffer.from([0, 1, 2]))
  const diff = await getDiff(cwd, { kind: 'uncommitted' })
  expect(diff.files.find(f => f.file === 'binary')?.binary).toBe(true)
  expect(diff.files.find(f => f.file === 'new\tfile')?.additions).toBe(1)
  expect(diff.files.find(f => f.file === 'file')?.hunks[0]?.lines).toEqual([
    { kind: 'delete', text: 'original', oldLine: 1, newLine: null },
    { kind: 'add', text: 'changed', oldLine: null, newLine: 1 },
  ])
})
it('handles renames, root commits and merge bases', async () => {
  const cwd = repo(); const root = git(cwd, 'rev-parse', 'HEAD')
  expect((await getDiff(cwd, { kind: 'commit', sha: root })).additions).toBe(1)
  git(cwd, 'checkout', '-b', 'feature'); renameSync(join(cwd, 'file'), join(cwd, 'renamed'))
  git(cwd, 'add', '-A'); git(cwd, 'commit', '-m', 'rename')
  const diff = await getDiff(cwd, { kind: 'branch', base: 'main' })
  expect(diff.files[0]).toMatchObject({ file: 'renamed', oldFile: 'file', renamed: true })
  expect(await listCommits(cwd, 1)).toMatchObject([{ subject: 'rename' }])
})
it('flags oversized files instead of returning unbounded content', async () => {
  const cwd = repo(); writeFileSync(join(cwd, 'large'), 'line\n'.repeat(10001))
  const diff = await getDiff(cwd, { kind: 'uncommitted' })
  expect(diff.truncated).toBe(true)
  expect(diff.files[0]).toMatchObject({ truncated: true, additions: 10001, hunks: [] })
})

it('does not read the second patch header of a type change as content', () => {
  const patch = 'diff --git a/x b/x\ndeleted file mode 100644\n--- a/x\n+++ /dev/null\n@@ -1 +0,0 @@\n-text\ndiff --git a/x b/x\nnew file mode 120000\n--- /dev/null\n+++ b/x\n@@ -0,0 +1 @@\n+target\n'
  expect(parseHunks(patch).map(hunk => hunk.lines.map(line => line.text))).toEqual([['text'], ['target']])
})

it('reports where the worktree sits in its repository', async () => {
  const cwd = repo(); mkdirSync(join(cwd, 'apps', 'web'), { recursive: true })
  writeFileSync(join(cwd, 'apps', 'web', 'a.ts'), 'a\n')
  expect(await getDiff(cwd, { kind: 'uncommitted' })).toMatchObject({ prefix: '' })
  expect(await getDiff(join(cwd, 'apps', 'web'), { kind: 'uncommitted' })).toMatchObject({ prefix: 'apps/web/', files: [{ file: 'apps/web/a.ts' }] })
})

it('shows everything between two commits that no branch holds', async () => {
  const cwd = repo(); const base = git(cwd, 'rev-parse', 'HEAD')
  writeFileSync(join(cwd, 'first'), 'a\n'); git(cwd, 'add', '.'); git(cwd, 'commit', '-m', 'first')
  writeFileSync(join(cwd, 'second'), 'b\n'); git(cwd, 'add', '.'); git(cwd, 'commit', '-m', 'second')
  const head = git(cwd, 'rev-parse', 'HEAD')
  git(cwd, 'update-ref', 'refs/agentkeeper/assignments/x', head); git(cwd, 'reset', '--hard', base)
  expect((await getDiff(cwd, { kind: 'range', base, head })).files.map(file => file.file)).toEqual(['first', 'second'])
})
