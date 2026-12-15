import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type Database from 'better-sqlite3'
import { canonicalPath } from './canonical-path'

const exec = promisify(execFile)

async function git(projectPath: string, args: string[]): Promise<string> {
  const { stdout } = await exec('git', args, { cwd: projectPath, maxBuffer: 10 * 1024 * 1024 })
  return stdout
}

/** ADE #1 stores turn snapshots below this prefix. Expected old values keep
 * a concurrent writer's updated ref from being deleted. */
export async function pruneTurnRefs(projectPath: string, agentLocalIds: readonly string[]): Promise<number> {
  let removed = 0
  for (const id of new Set(agentLocalIds)) {
    const prefix = `refs/agentkeeper/turns/${id}/`
    const output = await git(projectPath, ['for-each-ref', '--format=%(refname) %(objectname)', prefix])
    for (const line of output.split('\n').filter(Boolean)) {
      const divider = line.lastIndexOf(' ')
      if (divider < 0) continue
      const ref = line.slice(0, divider)
      const old = line.slice(divider + 1)
      if (!ref.startsWith(prefix) || !/^[0-9a-f]{40,64}$/i.test(old)) continue
      await git(projectPath, ['update-ref', '-d', ref, old])
      removed++
    }
  }
  return removed
}

/** ADE #1 owns this table. Until its migration lands, cleanup remains a no-op.
 * Notes from another worktree are never archived just because a session used
 * both folders. */
export function archiveReviewNotes(sqlite: InstanceType<typeof Database>, worktreePath: string): number {
  const table = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'review_notes'").get()
  if (!table) return 0
  const result = sqlite.prepare(`
    UPDATE review_notes SET status = 'archived'
    WHERE worktree_path = ? AND status <> 'archived'
  `).run(canonicalPath(worktreePath))
  return result.changes
}
