import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import { and, asc, eq, ne } from 'drizzle-orm'
import type { GitDiffStatFile, RemoveWorktreeResult, WorktreeInfo, WorktreeRecord, WorktreeRecordStatus } from '../shared/ipc-contract'
import { isGeneralProject } from '../shared/ipc-contract'
import { t } from './translate'
import { releasePortOffset, runWorktreeCreatedHooks, runWorktreeRemovingHooks } from './project-actions'
import { getDb } from './db/index'
import { sessions, worktrees } from './db/schema'

const exec = promisify(execFile)

/**
 * Sanitize a free-form name into a valid git branch segment.
 * Lowercase, hyphens for whitespace/underscores, stripped of
 * disallowed characters, capped at 80 chars. Falls back to "job".
 */
export function sanitizeBranch(name: string): string {
  const clean = name
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9./-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^[-./]+|[-./]+$/g, '')
    .slice(0, 80)
  return clean || 'job'
}

/**
 * Worktree root: `<projectPath>--worktrees/`.
 * Matches the convention Claude Code uses when users create worktrees
 * alongside a project (visible in ~/.claude/projects/ encoded dirs).
 */
export function worktreesRoot(projectPath: string): string {
  return `${projectPath}--worktrees`
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await exec('git', args, {
    cwd,
    maxBuffer: 10 * 1024 * 1024,
  })
  return stdout
}

async function ensureGitRepo(projectPath: string): Promise<void> {
  try {
    await git(projectPath, ['rev-parse', '--is-inside-work-tree'])
  } catch {
    throw new Error(t('errors.worktrees.isNotAGitRepository', { projectPath }))
  }
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

export interface CreateWorktreeOptions {
  /** Exact commit-ish to branch from. Defaults to HEAD for legacy callers. */
  baseRef?: string
  branchRequest: string
  /** Skip copy globs and worktree.created actions. */
  skipSetup?: boolean
  createdBySession?: string
}

async function branchExists(projectPath: string, branch: string): Promise<boolean> {
  try {
    await git(projectPath, ['rev-parse', '--verify', `refs/heads/${branch}`])
    return true
  } catch {
    return false
  }
}

/**
 * Find a branch name derived from `base` that has neither a worktree on
 * disk nor an existing ref in the repo. Returns { branch, path } ready for
 * `git worktree add -b`.
 */
async function findFreeBranch(
  projectPath: string,
  rootDir: string,
  base: string,
): Promise<{ branch: string; wtPath: string }> {
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`
    const wtPath = path.join(rootDir, candidate)
    const pathTaken = await pathExists(wtPath)
    const refTaken = await branchExists(projectPath, candidate)
    if (!pathTaken && !refTaken) {
      return { branch: candidate, wtPath }
    }
  }
  throw new Error(t('errors.worktrees.exhaustedSearchForAFreeBranch', { base }))
}

export async function createWorktree(
  projectPath: string,
  opts: CreateWorktreeOptions,
): Promise<WorktreeInfo> {
  await ensureGitRepo(projectPath)
  const baseRef = opts.baseRef?.trim() || 'HEAD'
  try {
    await git(projectPath, ['rev-parse', '--verify', `${baseRef}^{commit}`]) // i18n-ignore: git revspec
  } catch {
    throw new Error(t('errors.worktrees.cannotCreateWorktreeBaseRefDoes', { baseRef }))
  }
  const base = sanitizeBranch(opts.branchRequest)
  const rootDir = worktreesRoot(projectPath)

  await fs.mkdir(rootDir, { recursive: true })

  const { branch, wtPath } = await findFreeBranch(projectPath, rootDir, base)

  try {
    await git(projectPath, ['worktree', 'add', '-b', branch, wtPath, baseRef])
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(t('errors.worktrees.gitWorktreeAddFailed', { message }))
  }

  const head = (await git(wtPath, ['rev-parse', 'HEAD'])).trim()
  recordWorktree({
    path: wtPath,
    projectPath,
    branch,
    baseRef: await mergeTargetFor(projectPath, baseRef),
    head,
    createdBySession: opts.createdBySession ?? null,
    owned: true,
  })
  if (opts.skipSetup) return { path: wtPath, branch, head }
  const setup = await runWorktreeCreatedHooks(projectPath, wtPath)
  return { path: wtPath, branch, head, ...(setup.outcome === 'none' ? {} : { setup }) }
}

export async function listWorktrees(
  projectPath: string,
): Promise<WorktreeInfo[]> {
  try {
    await ensureGitRepo(projectPath)
  } catch {
    return []
  }
  const out = await git(projectPath, ['worktree', 'list', '--porcelain'])
  const blocks = out.split(/\n\n+/).filter((b) => b.trim().length > 0)
  const result: WorktreeInfo[] = []
  for (const block of blocks) {
    const kv: Record<string, string> = {}
    for (const line of block.split('\n')) {
      const [key, ...rest] = line.split(' ')
      if (key) kv[key] = rest.join(' ')
    }
    const wtPath = kv['worktree']
    if (!wtPath) continue
    result.push({
      path: wtPath,
      branch: (kv['branch'] ?? '').replace(/^refs\/heads\//, ''),
      head: kv['HEAD'] ?? '',
    })
  }
  return result
}

export async function removeWorktree(
  projectPath: string,
  worktreePath: string,
  options: { force?: boolean; ignoreCleanupFailure?: boolean } = {},
): Promise<RemoveWorktreeResult> {
  if (path.resolve(worktreePath) === path.resolve(projectPath)) {
    throw new Error(t('errors.worktrees.cannotRemoveMainCheckout'))
  }
  const cleanup = await runWorktreeRemovingHooks(projectPath, worktreePath)
  if (cleanup.outcome === 'failed' && !options.ignoreCleanupFailure) return { removed: false, cleanup }
  const args = ['worktree', 'remove']
  if (options.force) args.push('--force')
  args.push(worktreePath)
  await git(projectPath, args)
  releasePortOffset(path.resolve(worktreePath))
  markWorktreeRemoved(worktreePath)
  return { removed: true, ...(cleanup.outcome === 'none' ? {} : { cleanup }) }
}

// ─── Ownership registry ──────────────────────────────────────────────────────

/** Paths are compared after symlink resolution: git prints real paths, while
 *  sessions keep the path createWorktree returned (e.g. /var vs /private/var). */
export function canonicalPath(p: string): string {
  const resolved = path.resolve(p)
  try {
    return fsSync.realpathSync.native(resolved)
  } catch {
    try {
      return path.join(fsSync.realpathSync.native(path.dirname(resolved)), path.basename(resolved))
    } catch {
      return resolved
    }
  }
}

/** The branch a worktree should be merged back into. A bare `HEAD` base is
 *  resolved to the checkout's current branch so "merged" stays meaningful
 *  after the checkout moves on. */
async function mergeTargetFor(projectPath: string, baseRef: string): Promise<string | null> {
  if (baseRef !== 'HEAD') return baseRef
  try {
    return (await git(projectPath, ['symbolic-ref', '--short', 'HEAD'])).trim() || null
  } catch {
    return null
  }
}

function rowToRecord(row: typeof worktrees.$inferSelect): WorktreeRecord {
  return {
    path: row.path,
    projectPath: row.projectPath,
    branch: row.branch,
    baseRef: row.baseRef,
    head: row.head,
    createdBySession: row.createdBySession,
    createdAt: row.createdAt,
    owned: row.owned === 1,
    status: row.status as WorktreeRecordStatus,
    archivedTag: row.archivedTag,
    removedAt: row.removedAt,
  }
}

export function recordWorktree(entry: {
  path: string
  projectPath: string
  branch: string | null
  baseRef: string | null
  head: string | null
  createdBySession: string | null
  owned: boolean
  createdAt?: number
}): void {
  const key = canonicalPath(entry.path)
  getDb().insert(worktrees).values({
    path: key,
    projectPath: canonicalPath(entry.projectPath),
    branch: entry.branch,
    baseRef: entry.baseRef,
    head: entry.head,
    createdBySession: entry.createdBySession,
    createdAt: entry.createdAt ?? Date.now(),
    owned: entry.owned ? 1 : 0,
    status: 'active',
  }).onConflictDoUpdate({
    // A path reused after removal is a new worktree.
    target: worktrees.path,
    set: {
      projectPath: canonicalPath(entry.projectPath),
      branch: entry.branch,
      baseRef: entry.baseRef,
      head: entry.head,
      createdBySession: entry.createdBySession,
      createdAt: entry.createdAt ?? Date.now(),
      owned: entry.owned ? 1 : 0,
      status: 'active',
      archivedTag: null,
      removedAt: null,
    },
  }).run()
}

export function getWorktreeRecord(worktreePath: string): WorktreeRecord | null {
  const row = getDb().select().from(worktrees).where(eq(worktrees.path, canonicalPath(worktreePath))).get()
  return row ? rowToRecord(row) : null
}

export function listWorktreeRecords(projectPath?: string): WorktreeRecord[] {
  const q = getDb().select().from(worktrees)
  const rows = projectPath
    ? q.where(eq(worktrees.projectPath, canonicalPath(projectPath))).orderBy(asc(worktrees.createdAt)).all()
    : q.orderBy(asc(worktrees.createdAt)).all()
  return rows.map(rowToRecord)
}

export function setWorktreeOwner(worktreePath: string, sessionLocalId: string): void {
  getDb().update(worktrees)
    .set({ createdBySession: sessionLocalId })
    .where(and(eq(worktrees.path, canonicalPath(worktreePath)), eq(worktrees.owned, 1)))
    .run()
}

export function markWorktreeArchived(worktreePath: string, tag: string): void {
  getDb().update(worktrees)
    .set({ archivedTag: tag, status: 'archived' })
    .where(and(eq(worktrees.path, canonicalPath(worktreePath)), ne(worktrees.status, 'removed')))
    .run()
}

export function markWorktreeRemoved(worktreePath: string): void {
  getDb().update(worktrees)
    .set({ status: 'removed', removedAt: Date.now() })
    .where(and(eq(worktrees.path, canonicalPath(worktreePath)), ne(worktrees.status, 'removed')))
    .run()
}

function sessionsUsing(worktreePath: string): Array<{ localId: string; startedAt: number }> {
  const target = canonicalPath(worktreePath)
  return getDb()
    .select({ localId: sessions.localId, startedAt: sessions.startedAt, worktreePath: sessions.worktreePath })
    .from(sessions)
    .all()
    .filter((row) => row.worktreePath && canonicalPath(row.worktreePath) === target)
    .sort((a, b) => a.startedAt - b.startedAt)
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/** Bring the registry in line with `git worktree list`: rows whose worktree
 *  is gone become removed, unknown worktrees are recorded as foreign unless
 *  they sit under our worktree root and a session used them (created before
 *  the registry existed). */
export async function reconcileWorktrees(projectPath: string): Promise<void> {
  if (isGeneralProject(projectPath)) return
  let listed: WorktreeInfo[]
  try {
    await ensureGitRepo(projectPath)
    listed = await listWorktrees(projectPath)
  } catch {
    return
  }
  const main = canonicalPath(projectPath)
  const root = canonicalPath(worktreesRoot(projectPath))
  const live = new Map(listed.map((wt) => [canonicalPath(wt.path), wt]))
  live.delete(main)

  for (const record of listWorktreeRecords(projectPath)) {
    if (record.status !== 'removed' && !live.has(record.path)) markWorktreeRemoved(record.path)
  }
  for (const [wtPath, wt] of live) {
    const record = getWorktreeRecord(wtPath)
    const users = sessionsUsing(wtPath)
    if (record && record.status !== 'removed') {
      if (record.owned && !record.createdBySession && users[0]) setWorktreeOwner(wtPath, users[0].localId)
      if (wt.head && wt.head !== record.head) {
        getDb().update(worktrees).set({ head: wt.head }).where(eq(worktrees.path, wtPath)).run()
      }
      continue
    }
    const owned = isInside(root, wtPath) && users.length > 0
    recordWorktree({
      path: wtPath,
      projectPath,
      branch: wt.branch || null,
      baseRef: null,
      head: wt.head || null,
      createdBySession: owned ? users[0]!.localId : null,
      owned,
      createdAt: users[0]?.startedAt ?? (await birthtime(wtPath)),
    })
  }
}

async function birthtime(p: string): Promise<number> {
  try {
    const stat = await fs.stat(p)
    return Math.round(stat.birthtimeMs || stat.ctimeMs)
  } catch {
    return Date.now()
  }
}

export async function reconcileAllWorktrees(projectPaths: string[]): Promise<void> {
  for (const projectPath of projectPaths) {
    try {
      await reconcileWorktrees(projectPath)
    } catch (err) {
      console.warn('[worktrees] reconcile failed for', projectPath, err)
    }
  }
}

function parseNumstat(output: string): GitDiffStatFile[] {
  const result: GitDiffStatFile[] = []
  for (const line of output.trim().split('\n')) {
    if (!line.trim()) continue
    const parts = line.split('\t')
    if (parts.length < 3) continue
    // Binary files show '-' instead of numbers — treat as 0
    const added = parseInt(parts[0] ?? '-', 10)
    const removed = parseInt(parts[1] ?? '-', 10)
    const file = parts[2] ?? ''
    if (!file) continue
    result.push({
      file,
      added: Number.isNaN(added) ? 0 : added,
      removed: Number.isNaN(removed) ? 0 : removed,
    })
  }
  return result
}

/**
 * Returns per-file diff stats (added/removed line counts) between HEAD and
 * a base ref. When no `baseBranch` is given, tries to find the merge-base
 * with the remote default branch so the diff covers only the worktree's own
 * changes since it branched off.
 */
export async function gitDiffStat(
  worktreePath: string,
  baseBranch?: string,
): Promise<GitDiffStatFile[]> {
  let base: string

  if (baseBranch) {
    base = baseBranch
  } else {
    // Try common remote default-branch names in order.
    const candidates = ['origin/HEAD', 'origin/main', 'origin/master']
    let mergeBase: string | null = null
    for (const candidate of candidates) {
      try {
        const out = await git(worktreePath, ['merge-base', 'HEAD', candidate])
        mergeBase = out.trim()
        break
      } catch {
        // try next candidate
      }
    }
    base = mergeBase ?? 'HEAD'
  }

  const args =
    base === 'HEAD'
      ? ['diff', '--numstat']
      : ['diff', '--numstat', `${base}..HEAD`]

  const output = await git(worktreePath, args)
  return parseNumstat(output)
}
