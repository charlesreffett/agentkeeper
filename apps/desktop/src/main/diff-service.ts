import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { realpath } from 'node:fs/promises'
import { and, desc, eq } from 'drizzle-orm'
import type { DiffSource, DiffResult, DiffFile, DiffHunk, DiffCommit, TurnSnapshot } from '../shared/diffs'
import { t } from './translate'
import { getDb } from './db'
import { turnSnapshots } from './db/schema'
import { DIFF_ARGS, snapshot, worktreeRoot } from './turn-snapshots'

const exec = promisify(execFile)
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
export async function diffGit(worktree: string, args: string[], maxBuffer = 32 * 1024 * 1024): Promise<string> {
  return (await exec('git', ['-C', worktree, ...args], { maxBuffer, timeout: 60_000 })).stdout
}
async function commit(worktree: string, ref: string): Promise<string> {
  return (await diffGit(worktree, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`])).trim() // i18n-ignore: git revspec
}
export async function listTurns(worktree: string): Promise<TurnSnapshot[]> {
  return getDb().select().from(turnSnapshots).where(eq(turnSnapshots.worktreePath, await realpath(worktree))).orderBy(desc(turnSnapshots.startedAt)).all()
}
export async function diffRange(worktree: string, source: DiffSource): Promise<string[]> {
  if (source.kind === 'turn') {
    const row = getDb().select().from(turnSnapshots).where(and(eq(turnSnapshots.agentLocalId, source.agent), eq(turnSnapshots.turn, source.turn))).get()
    if (!row || row.worktreePath !== await realpath(worktree)) throw new Error(t('errors.diffs.wrongWorktree'))
    if (!row.startRef || !row.endRef) throw new Error(row.skipReason ?? t('errors.diffs.turnNotFinished'))
    return [(await diffGit(worktree, ['rev-parse', '--verify', `${row.startRef}^{tree}`])).trim(), (await diffGit(worktree, ['rev-parse', '--verify', `${row.endRef}^{tree}`])).trim()] // i18n-ignore: git revspec
  }
  if (source.kind === 'commit') {
    const sha = await commit(worktree, source.sha)
    let parent: string
    try { parent = await commit(worktree, `${sha}^`) } catch { parent = EMPTY_TREE }
    return [parent, sha]
  }
  if (source.kind === 'range') return [await commit(worktree, source.base), await commit(worktree, source.head)]
  if (source.kind === 'uncommitted') {
    const current = await snapshot(worktree)
    if (!current.commit) throw new Error(current.reason ?? t('errors.diffs.snapshotFailed'))
    let head: string
    try { head = await commit(worktree, 'HEAD') } catch { head = EMPTY_TREE }
    return [head, current.commit]
  }
  const head = await commit(worktree, 'HEAD')
  for (const candidate of source.base ? [source.base] : ['origin/HEAD', 'origin/main', 'origin/master', 'main', 'master']) {
    try {
      const base = await commit(worktree, candidate)
      return [(await diffGit(worktree, ['merge-base', head, base])).trim(), head]
    } catch (error) { if (source.base) throw error }
  }
  return [head, head]
}
export function parseHunks(patch: string): DiffHunk[] {
  const hunks: DiffHunk[] = []
  let hunk: DiffHunk | undefined
  let oldLine = 0; let newLine = 0
  for (const line of patch.split('\n')) {
    // A type change (file to symlink) is two patches for one path.
    if (line.startsWith('diff --git ')) { hunk = undefined; continue }
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (match) {
      oldLine = Number(match[1]); newLine = Number(match[2])
      hunk = { header: line, lines: [] }; hunks.push(hunk)
    } else if (hunk && /^[ +\-]/.test(line)) {
      const kind = line[0] === '+' ? 'add' : line[0] === '-' ? 'delete' : 'context'
      hunk.lines.push({ kind, text: line.slice(1), oldLine: kind === 'add' ? null : oldLine++, newLine: kind === 'delete' ? null : newLine++ })
    }
  }
  return hunks
}
export async function getDiff(worktree: string, source: DiffSource): Promise<DiffResult> {
  const range = await diffRange(worktree, source)
  const prefix = (await diffGit(worktree, ['rev-parse', '--show-prefix'])).replace(/\r?\n$/, '')
  // Diff paths are relative to the root even when the project is a subfolder.
  worktree = await worktreeRoot(worktree)
  const common = [...DIFF_ARGS, '--find-renames', ...range]
  const names = (await diffGit(worktree, [...common, '--name-status', '-z', '--'])).split('\0')
  const files: DiffFile[] = []
  for (let i = 0; i < names.length && names[i];) {
    const status = names[i++]!
    const first = names[i++]!
    const renamed = status.startsWith('R') || status.startsWith('C')
    files.push({ file: renamed ? names[i++]! : first, oldFile: renamed ? first : null, status: status[0]!, renamed, binary: false, additions: 0, deletions: 0, truncated: false, hunks: [] })
  }
  const totalFiles = files.length
  files.splice(1000)
  let payloadBytes = 0
  // Bound parallel Git processes and IPC payloads independently of repo size.
  for (let i = 0; i < files.length; i += 4) await Promise.all(files.slice(i, i + 4).map(async file => {
    const paths = [...new Set([file.oldFile, file.file].filter((p): p is string => p !== null))].map(p => `:(literal)${p}`)
    const stats = await diffGit(worktree, [...common, '--numstat', '-z', '--', ...paths])
    const match = /^(\d+|-)\t(\d+|-)\t/.exec(stats)
    file.binary = match?.[1] === '-'
    file.additions = Number(match?.[1]) || 0; file.deletions = Number(match?.[2]) || 0
    if (file.binary) return
    if (payloadBytes >= 8 * 1024 * 1024 || file.additions + file.deletions > 10_000) { file.truncated = true; return }
    try {
      const patch = await diffGit(worktree, [...common, '--unified=3', '--', ...paths], 512 * 1024)
      payloadBytes += Buffer.byteLength(patch)
      file.hunks = parseHunks(patch)
    } catch (error) {
      if ((error as { code?: string }).code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw error
      file.truncated = true
    }
  }))
  return { prefix, files, additions: files.reduce((sum, f) => sum + f.additions, 0), deletions: files.reduce((sum, f) => sum + f.deletions, 0), truncated: totalFiles > files.length || files.some(f => f.truncated) }
}
export async function listCommits(worktree: string, limit = 100): Promise<DiffCommit[]> {
  const count = Number.isFinite(limit) ? Math.max(1, Math.min(100, Math.floor(limit))) : 100
  try { await commit(worktree, 'HEAD') } catch { return [] }
  const output = await diffGit(worktree, ['log', '--no-show-signature', `-${count}`, '--format=%H%x00%ct%x00%s%x00'])
  const parts = output.split('\0'); const commits: DiffCommit[] = []
  for (let i = 0; i + 2 < parts.length; i += 3) commits.push({ sha: parts[i]!.trim(), timestamp: Number(parts[i + 1]) * 1000, subject: parts[i + 2]! })
  return commits
}
