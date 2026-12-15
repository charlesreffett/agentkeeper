import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type {
  WorktreeEvaluation,
  WorktreeMergeState,
  WorktreeRecord,
  WorktreeSafetyReason,
} from '../shared/ipc-contract'
import { canonicalPath } from './canonical-path'

const exec = promisify(execFile)

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, maxBuffer: 10 * 1024 * 1024 })
  return stdout
}

async function gitOk(cwd: string, args: string[]): Promise<boolean> {
  try {
    await git(cwd, args)
    return true
  } catch {
    return false
  }
}

export type WorkspaceUserKind = 'live-session' | 'parked-session' | 'agency-runtime' | 'running-action' | 'pending-approval'

export interface WorkspaceUser {
  kind: WorkspaceUserKind
  /** Agent, agency instance, action run, or approval id. */
  id: string
  /** Session the user belongs to, so a cleanup that stops it can discount it. */
  sessionLocalId: string | null
  /** Project actions only: servers are stopped by cleanup, tasks are waited on. */
  actionKind?: 'task' | 'server'
  label?: string
}

export interface SafetyDeps {
  getRecord(worktreePath: string): WorktreeRecord | null
  /** Everything currently working in the folder (canonical path). */
  usersOf(worktreePath: string): WorkspaceUser[]
  /** True when the hosting provider reports a merged PR for this branch. */
  pullRequestMerged?(projectPath: string, branch: string, head: string | null): boolean
}

export interface EvaluateOptions {
  /** Sessions the caller is about to stop; their own use of the folder does not block. */
  stoppingSessions?: ReadonlySet<string>
  /** Cleanup stops dev servers in the worktree, so they do not block it. */
  stopsServers?: boolean
  /** Treat an unmerged branch as fine because it will be tagged first. */
  archiveUnmerged?: boolean
}

export function archiveTagFor(branch: string | null, head: string | null): string {
  if (branch) return `archive/${branch}`
  return `archive/detached-${(head ?? 'unknown').slice(0, 12)}`
}

async function defaultBase(cwd: string): Promise<string | null> {
  try {
    const ref = (await git(cwd, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).trim()
    if (ref) return ref
  } catch { /* no origin/HEAD */ }
  for (const candidate of ['main', 'master', 'origin/main', 'origin/master']) {
    if (await gitOk(cwd, ['rev-parse', '--verify', '--quiet', `${candidate}^{commit}`])) return candidate // i18n-ignore: git revspec
  }
  return null
}

/** A local base is often behind the remote that actually received the merge,
 *  so both are checked. */
async function baseCandidates(cwd: string, base: string): Promise<string[]> {
  const out = [base]
  if (!base.includes('/') || !(await gitOk(cwd, ['rev-parse', '--verify', '--quiet', `refs/remotes/${base}`]))) {
    try {
      const upstream = (await git(cwd, ['rev-parse', '--abbrev-ref', `${base}@{upstream}`])).trim() // i18n-ignore: git revspec
      if (upstream && !out.includes(upstream)) out.push(upstream)
    } catch { /* no upstream */ }
    const origin = `origin/${base}`
    if (!out.includes(origin) && (await gitOk(cwd, ['rev-parse', '--verify', '--quiet', `refs/remotes/${origin}`]))) out.push(origin)
  }
  const valid: string[] = []
  for (const ref of out) {
    if (await gitOk(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])) valid.push(ref) // i18n-ignore: git revspec
  }
  return valid
}

/** Squash merges leave no ancestry, so build a throwaway commit with the
 *  branch's whole diff and ask `git cherry` whether the base already holds an
 *  equivalent patch. */
async function squashMergedInto(cwd: string, base: string, head: string): Promise<boolean> {
  try {
    const mergeBase = (await git(cwd, ['merge-base', base, head])).trim()
    if (!mergeBase) return false
    const tree = (await git(cwd, ['rev-parse', `${head}^{tree}`])).trim() // i18n-ignore: git revspec
    const squashed = (await git(cwd, ['commit-tree', tree, '-p', mergeBase, '-m', 'agentkeeper squash probe'])).trim() // i18n-ignore: internal git commit
    const cherry = (await git(cwd, ['cherry', base, squashed])).trim()
    return cherry.startsWith('-')
  } catch {
    return false
  }
}

async function cherryPicked(cwd: string, base: string, head: string): Promise<boolean> {
  try {
    const lines = (await git(cwd, ['cherry', base, head])).trim().split('\n').filter(Boolean)
    return lines.length > 0 && lines.every((l) => l.startsWith('-'))
  } catch {
    return false
  }
}

export async function mergeStateOf(
  cwd: string,
  record: WorktreeRecord | null,
  branch: string | null,
  head: string,
  deps: Pick<SafetyDeps, 'pullRequestMerged'>,
): Promise<{ state: WorktreeMergeState; base: string | null }> {
  const tag = archiveTagFor(branch, head)
  try {
    const tagged = (await git(cwd, ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`])).trim() // i18n-ignore: git revspec
    if (tagged === head) return { state: 'archived', base: record?.baseRef ?? null }
  } catch { /* no tag */ }

  const base = record?.baseRef ?? (await defaultBase(cwd))
  if (base) {
    const candidates = await baseCandidates(cwd, base)
    for (const ref of candidates) {
      if (await gitOk(cwd, ['merge-base', '--is-ancestor', head, ref])) return { state: 'merged', base }
    }
    for (const ref of candidates) {
      if (await cherryPicked(cwd, ref, head) || await squashMergedInto(cwd, ref, head)) {
        return { state: 'squash-merged', base }
      }
    }
  }
  if (record && branch && deps.pullRequestMerged?.(record.projectPath, branch, head)) {
    return { state: 'pr-merged', base }
  }
  return { state: 'unmerged', base }
}

async function dirtyState(cwd: string): Promise<{ uncommitted: number; untracked: number }> {
  // porcelain=v2 leaves ignored files out unless --ignored is passed.
  const out = await git(cwd, ['status', '--porcelain=v2', '--untracked-files=all'])
  let uncommitted = 0
  let untracked = 0
  for (const line of out.split('\n')) {
    if (!line) continue
    if (line.startsWith('?')) untracked++
    else if (line.startsWith('1') || line.startsWith('2') || line.startsWith('u')) uncommitted++
  }
  return { uncommitted, untracked }
}

async function isMainCheckout(cwd: string): Promise<boolean> {
  try {
    const out = (await git(cwd, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'])).trim().split('\n')
    return out.length === 2 && canonicalPath(out[0]!) === canonicalPath(out[1]!)
  } catch {
    return false
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

export async function evaluateWorktree(
  worktreePath: string,
  deps: SafetyDeps,
  options: EvaluateOptions = {},
): Promise<WorktreeEvaluation> {
  const target = canonicalPath(worktreePath)
  const record = deps.getRecord(target)
  const reasons: WorktreeSafetyReason[] = []
  let branch = record?.branch ?? null
  let head = record?.head ?? null
  let merge: WorktreeMergeState | null = null
  let base: string | null = record?.baseRef ?? null
  const present = await exists(target)

  if (record && canonicalPath(record.projectPath) === target) reasons.push({ code: 'main-checkout' })
  else if (present && await isMainCheckout(target)) reasons.push({ code: 'main-checkout' })

  if (!record || !record.owned) reasons.push({ code: 'not-owned' })
  else if (record.status === 'removed') reasons.push({ code: 'already-removed' })

  if (present && !reasons.some((r) => r.code === 'main-checkout')) {
    try {
      head = (await git(target, ['rev-parse', 'HEAD'])).trim()
      branch = (await git(target, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
      if (branch === 'HEAD') branch = null
      const dirty = await dirtyState(target)
      if (dirty.uncommitted > 0) reasons.push({ code: 'uncommitted-changes', count: dirty.uncommitted })
      if (dirty.untracked > 0) reasons.push({ code: 'untracked-files', count: dirty.untracked })
      const merged = await mergeStateOf(target, record, branch, head, deps)
      merge = merged.state
      base = merged.base
      if (merge === 'unmerged' && !options.archiveUnmerged) reasons.push({ code: 'unmerged', base })
    } catch (err) {
      reasons.push({ code: 'git-error', detail: err instanceof Error ? err.message : String(err) })
    }
  }

  const stopping = options.stoppingSessions ?? new Set<string>()
  for (const user of deps.usersOf(target)) {
    if (user.sessionLocalId && stopping.has(user.sessionLocalId)) continue
    if (user.kind === 'running-action' && user.actionKind === 'server' && options.stopsServers) continue
    reasons.push({
      code: user.kind,
      id: user.id,
      sessionLocalId: user.sessionLocalId,
      ...(user.label ? { detail: user.label } : {}),
    })
  }

  return {
    path: target,
    projectPath: record?.projectPath ?? null,
    exists: present,
    branch,
    head,
    base,
    merge,
    owned: record?.owned ?? false,
    status: record?.status ?? null,
    createdBySession: record?.createdBySession ?? null,
    createdAt: record?.createdAt ?? null,
    archiveTag: merge === 'unmerged' ? archiveTagFor(branch, head) : (record?.archivedTag ?? null),
    safe: reasons.length === 0,
    reasons,
  }
}

/** Distinct folders are compared canonically so a symlinked or /private-
 *  prefixed spelling of the same path still matches. */
export function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  return canonicalPath(a) === canonicalPath(b)
}

export function isInsidePath(parent: string, child: string): boolean {
  const rel = path.relative(canonicalPath(parent), canonicalPath(child))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}
