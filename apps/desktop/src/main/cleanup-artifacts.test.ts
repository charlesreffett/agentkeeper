import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { archiveReviewNotes, deleteTurnRefIfUnchanged, pruneTurnRefs } from './cleanup-artifacts'
import { canonicalPath } from './canonical-path'

const roots: string[] = []
const databases: Array<InstanceType<typeof Database>> = []

afterEach(() => {
  for (const db of databases.splice(0)) db.close()
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

function repo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-cleanup-artifacts-'))
  roots.push(root)
  execFileSync('git', ['init', '-q', root])
  execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-q', '-m', 'initial'])
  return root
}

function git(root: string, ...args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
}

describe('cleanup artifacts', () => {
  it('prunes only the selected agents turn refs and is idempotent', async () => {
    const root = repo()
    const refA = 'refs/agentkeeper/turns/agent-a/1-start'
    const refB = 'refs/agentkeeper/turns/agent-b/1-end'
    git(root, 'update-ref', refA, 'HEAD')
    git(root, 'update-ref', refB, 'HEAD')
    expect(await pruneTurnRefs(root, ['agent-a'])).toBe(1)
    expect(await pruneTurnRefs(root, ['agent-a'])).toBe(0)
    expect(git(root, 'for-each-ref', '--format=%(refname)', 'refs/agentkeeper/turns')).toBe(refB)
  })

  it('leaves a ref changed by another writer in place', async () => {
    const root = repo()
    const ref = 'refs/agentkeeper/turns/agent-a/1-start'
    const old = git(root, 'rev-parse', 'HEAD')
    git(root, 'update-ref', ref, old)
    git(root, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-q', '-m', 'next')
    const next = git(root, 'rev-parse', 'HEAD')
    git(root, 'update-ref', ref, next)
    expect(await deleteTurnRefIfUnchanged(root, ref, old)).toBe(false)
    expect(git(root, 'rev-parse', ref)).toBe(next)
  })

  it('archives only notes for the removed worktree and tolerates a missing future table', () => {
    const db = new Database(':memory:')
    databases.push(db)
    expect(archiveReviewNotes(db, '/tmp/worktree-a')).toBe(0)
    db.exec("CREATE TABLE review_notes (id TEXT PRIMARY KEY, worktree_path TEXT NOT NULL, status TEXT NOT NULL)")
    const a = canonicalPath('/tmp/worktree-a')
    const b = canonicalPath('/tmp/worktree-b')
    db.prepare('INSERT INTO review_notes VALUES (?, ?, ?)').run('a', a, 'sent')
    db.prepare('INSERT INTO review_notes VALUES (?, ?, ?)').run('b', b, 'draft')
    expect(archiveReviewNotes(db, a)).toBe(1)
    expect(archiveReviewNotes(db, a)).toBe(0)
    expect(db.prepare('SELECT status FROM review_notes WHERE id = ?').get('a')).toEqual({ status: 'archived' })
    expect(db.prepare('SELECT status FROM review_notes WHERE id = ?').get('b')).toEqual({ status: 'draft' })
  })
})
