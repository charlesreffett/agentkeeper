import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { copyFile, mkdtemp, realpath, rm, lstat, stat, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { and, eq, max } from 'drizzle-orm'
import { t } from './translate'
import { getDb } from './db'
import { turnSnapshots, appState } from './db/schema'

const exec = promisify(execFile)
/** Neutralizes user Git configuration (colors, prefixes, external drivers) that
 * would make a patch unparseable or impossible to apply. */
export const DIFF_ARGS = ['-c', 'diff.suppressBlankEmpty=false', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', '--submodule=short', '--src-prefix=a/', '--dst-prefix=b/']
export async function worktreeRoot(worktree: string): Promise<string> {
  return (await exec('git', ['-C', worktree, 'rev-parse', '--show-toplevel'])).stdout.replace(/\r?\n$/, '')
}
/** Starting from the real index keeps its stat cache, so unchanged files are
 * not rehashed, and its sparse-checkout flags. The copy keeps an equal or older
 * mtime; a newer one would make Git trust entries edited in the same tick. */
async function seedIndex(source: string, target: string): Promise<boolean> {
  try {
    const { mtimeMs } = await stat(source)
    await copyFile(source, target)
    const seconds = Math.floor(mtimeMs / 1000)
    await utimes(target, seconds, seconds)
    return true
  } catch { return false }
}
export const MAX_UNTRACKED_BYTES = 50 * 1024 * 1024
function snapshotEnv(directory: string): NodeJS.ProcessEnv {
  return { ...process.env, GIT_INDEX_FILE: join(directory, 'index'), GIT_AUTHOR_NAME: 'AgentKeeper', GIT_AUTHOR_EMAIL: 'snapshots@agentkeeper.local', GIT_COMMITTER_NAME: 'AgentKeeper', GIT_COMMITTER_EMAIL: 'snapshots@agentkeeper.local' }
}
export async function snapshot(worktree: string, ref?: string, limit = MAX_UNTRACKED_BYTES): Promise<{ commit: string | null; reason: string | null }> {
  const directory = await mkdtemp(join(tmpdir(), 'agentkeeper-index-'))
  const env = snapshotEnv(directory)
  const git = async (...args: string[]) => (await exec('git', ['-C', worktree, ...args], { env, maxBuffer: 64 * 1024 * 1024, timeout: 60_000 })).stdout.trimEnd()
  try {
    try { worktree = await git('rev-parse', '--show-toplevel') } catch { return { commit: null, reason: t('errors.diffs.notGitProject') } }
    let head: string | undefined
    try { head = await git('rev-parse', '--verify', 'HEAD') } catch { /* Unborn branch. */ }
    const gitDir = await git('rev-parse', '--absolute-git-dir')
    if (!await seedIndex(resolve(gitDir, 'index'), join(directory, 'index')) && head) await git('read-tree', head)
    let bytes = 0
    const untracked = await git('ls-files', '--others', '--exclude-standard', '-z')
    for (const file of untracked.split('\0').filter(Boolean)) {
      // A build or dev server can remove a file between the listing and here.
      bytes += await lstat(join(worktree, file)).then(info => info.size, () => 0)
      if (bytes > limit) return { commit: null, reason: t('errors.diffs.untrackedTooLarge', { mb: Math.round(limit / 1024 / 1024) }) }
    }
    await git('add', '-A')
    const tree = await git('write-tree')
    const commit = await git('commit-tree', tree, ...(head ? ['-p', head] : []), '-m', 'AgentKeeper turn snapshot') // i18n-ignore: commit message
    if (ref) await git('update-ref', ref, commit)
    return { commit, reason: null }
  } catch (error) {
    return { commit: null, reason: error instanceof Error ? error.message : String(error) }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

type ActiveTurn = { root: string; turn: number }
const recording = new Map<string, ActiveTurn>()
function isWorktreeMidTurn(root: string): boolean {
  return [...recording.values()].some(turn => turn.root === root)
}
export function turnRef(agent: string, turn: number, phase: 'start' | 'end'): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(agent) || !Number.isSafeInteger(turn) || turn < 1) throw new Error('Invalid turn reference') // i18n-ignore: internal invariant
  return `refs/agentkeeper/turns/${agent}/${turn}-${phase}`
}
const worktreeLocks = new Map<string, Promise<void>>()
export async function withWorktreeLock<T>(worktree: string, action: () => Promise<T>): Promise<T> {
  const previous = worktreeLocks.get(worktree) ?? Promise.resolve()
  let release!: () => void
  const current = new Promise<void>(resolve => { release = resolve })
  worktreeLocks.set(worktree, current)
  await previous
  try { return await action() }
  finally { release(); if (worktreeLocks.get(worktree) === current) worktreeLocks.delete(worktree) }
}
export async function beginTurn(agentLocalId: string, worktree: string): Promise<void> {
  try {
    const canonical = await realpath(worktree)
    const root = await worktreeRoot(canonical).catch(() => null)
    if (!root) return
    await withWorktreeLock(root, () => beginTurnLocked(agentLocalId, canonical, root))
  } catch (error) { console.warn('[turn-snapshots] start failed', error) }
}
async function beginTurnLocked(agentLocalId: string, worktree: string, root: string): Promise<void> {
  if (recording.has(agentLocalId)) return
  try {
    const db = getDb()
    const turn = (db.select({ value: max(turnSnapshots.turn) }).from(turnSnapshots).where(eq(turnSnapshots.agentLocalId, agentLocalId)).get()?.value ?? 0) + 1
    const others = [...recording.entries()].filter(([, value]) => value.root === root)
    recording.set(agentLocalId, { root, turn })
    for (const [agent, value] of others) db.update(turnSnapshots).set({ otherWritersDetected: true }).where(and(eq(turnSnapshots.agentLocalId, agent), eq(turnSnapshots.turn, value.turn))).run()
    db.insert(turnSnapshots).values({ agentLocalId, turn, worktreePath: worktree, startedAt: Date.now(), otherWritersDetected: others.length > 0 }).run()
    const ref = turnRef(agentLocalId, turn, 'start')
    const result = await snapshot(worktree, ref)
    db.update(turnSnapshots).set({ startRef: result.commit ? ref : null, skipReason: result.reason }).where(and(eq(turnSnapshots.agentLocalId, agentLocalId), eq(turnSnapshots.turn, turn))).run()
  } catch (error) { console.warn('[turn-snapshots] start failed', error) }
}
export async function endTurn(agentLocalId: string): Promise<void> {
  const current = recording.get(agentLocalId)
  if (!current) return
  await withWorktreeLock(current.root, () => endTurnLocked(agentLocalId, current))
}
async function endTurnLocked(agentLocalId: string, current: ActiveTurn): Promise<void> {
  if (recording.get(agentLocalId) !== current) return
  try {
    const ref = turnRef(agentLocalId, current.turn, 'end')
    const result = await snapshot(current.root, ref)
    const update: Partial<typeof turnSnapshots.$inferInsert> = { endRef: result.commit ? ref : null, endedAt: Date.now() }
    if (result.reason) update.skipReason = result.reason
    getDb().update(turnSnapshots).set(update).where(and(eq(turnSnapshots.agentLocalId, agentLocalId), eq(turnSnapshots.turn, current.turn))).run()
  } catch (error) { console.warn('[turn-snapshots] end failed', error) }
  finally { recording.delete(agentLocalId) }
}

export function takeRevertNotice(agentLocalId: string): string | null {
  const key = `turn-revert-notice/${agentLocalId}`
  const db = getDb()
  const note = db.select().from(appState).where(eq(appState.key, key)).get()
  if (!note) return null
  db.delete(appState).where(eq(appState.key, key)).run()
  return note.value
}

const REVERT_SUBJECT = 'Revert turn ' // i18n-ignore: commit message
export async function revertTurn(worktree: string, agentLocalId: string, turn: number): Promise<{ undoTurn: number }> {
  worktree = await realpath(worktree)
  const root = await worktreeRoot(worktree)
  return withWorktreeLock(root, async () => {
    if (isWorktreeMidTurn(root)) throw new Error(t('errors.diffs.agentWorking'))
    const db = getDb()
    const row = db.select().from(turnSnapshots).where(and(eq(turnSnapshots.agentLocalId, agentLocalId), eq(turnSnapshots.turn, turn))).get()
    if (!row || row.worktreePath !== worktree || !row.startRef || !row.endRef) throw new Error(t('errors.diffs.snapshotsUnavailable'))
    const undoTurn = (db.select({ value: max(turnSnapshots.turn) }).from(turnSnapshots).where(eq(turnSnapshots.agentLocalId, agentLocalId)).get()?.value ?? 0) + 1
    const startRef = turnRef(agentLocalId, undoTurn, 'start')
    const endRef = turnRef(agentLocalId, undoTurn, 'end')
    const subject = (await exec('git', ['-C', root, 'log', '-1', '--format=%s', row.endRef])).stdout.trim()
    const revertedTurn = subject.startsWith(REVERT_SUBJECT) ? subject.slice(REVERT_SUBJECT.length) : null
    const startedAt = Date.now()
    const before = await snapshot(worktree, startRef)
    if (!before.commit) throw new Error(before.reason ?? t('errors.diffs.snapshotFailed'))
    const directory = await mkdtemp(join(tmpdir(), 'agentkeeper-revert-'))
    const env = snapshotEnv(directory)
    const git = async (...args: string[]) => (await exec('git', ['-C', root, ...args], { env, maxBuffer: 64 * 1024 * 1024, timeout: 60_000 })).stdout
    try {
      // Git writes patches straight to disk: decoding them would corrupt
      // files that are not UTF-8.
      const writePatch = async (name: string, from: string, to: string) => {
        const path = join(directory, name)
        await git(...DIFF_ARGS, '--binary', `--output=${path}`, from, to, '--')
        return (await stat(path)).size > 0 ? path : null
      }
      const reversePatch = await writePatch('reverse.patch', row.startRef, row.endRef)
      if (!reversePatch) throw new Error(t('errors.diffs.nothingToRevert'))
      await git('read-tree', before.commit)
      // --cached isolates both successful merges and conflicted index entries.
      try { await git('apply', '--cached', '--reverse', '--3way', '--whitespace=nowarn', reversePatch) }
      catch { throw new Error(t('errors.diffs.revertConflict')) }
      const tree = (await git('write-tree')).trim()
      const applyPatch = await writePatch('apply.patch', before.commit, tree)
      if (!applyPatch) throw new Error(t('errors.diffs.alreadyReverted'))
      await git('apply', '--check', '--whitespace=nowarn', applyPatch)
      // Record the expected end tree before changing files, preserving undo even
      // if the process exits immediately after git apply succeeds.
      const endCommit = (await git('commit-tree', tree, '-p', before.commit, '-m', `${REVERT_SUBJECT}${turn}`)).trim()
      await git('update-ref', endRef, endCommit)
      db.insert(turnSnapshots).values({ agentLocalId, turn: undoTurn, worktreePath: worktree, startRef, endRef, startedAt, endedAt: Date.now() }).run()
      try { await git('apply', '--whitespace=nowarn', applyPatch) }
      catch (error) {
        db.delete(turnSnapshots).where(and(eq(turnSnapshots.agentLocalId, agentLocalId), eq(turnSnapshots.turn, undoTurn))).run()
        await git('update-ref', '-d', endRef)
        throw error
      }
      const key = `turn-revert-notice/${agentLocalId}`
      const prior = db.select().from(appState).where(eq(appState.key, key)).get()?.value
      const event = revertedTurn
        ? `The user undid the revert of turn ${revertedTurn}, so its changes are back.` // i18n-ignore: agent prompt
        : `Turn ${turn} was reverted by the user.` // i18n-ignore: agent prompt
      const value = [prior, `${event} Inspect the current worktree before continuing.`].filter(Boolean).join('\n') // i18n-ignore: agent prompt
      db.insert(appState).values({ key, value }).onConflictDoUpdate({ target: appState.key, set: { value } }).run()
      return { undoTurn }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
}

export async function pruneTurnRefs(scope: { agentLocalId: string } | { worktreePath: string }): Promise<number> {
  const { pruneTurnRefs: prune } = await import('./cleanup-artifacts')
  const { agents, sessions } = await import('./db/schema')
  const db = getDb()
  const condition = 'agentLocalId' in scope ? eq(turnSnapshots.agentLocalId, scope.agentLocalId) : eq(turnSnapshots.worktreePath, await realpath(scope.worktreePath).catch(() => scope.worktreePath))
  const rows = db.select().from(turnSnapshots).where(condition).all()
  let removed = 0
  for (const agentId of new Set(rows.map(row => row.agentLocalId))) {
    const agent = db.select().from(agents).where(eq(agents.localId, agentId)).get()
    const session = agent ? db.select().from(sessions).where(eq(sessions.localId, agent.sessionLocalId)).get() : undefined
    const paths = [...new Set(rows.filter(row => row.agentLocalId === agentId).map(row => row.worktreePath))]
    for (const worktree of paths) {
      // Refs are shared by every worktree, so the project checkout can delete
      // them after the agent's own worktree is gone.
      const root = await worktreeRoot(worktree).catch(() => session?.projectPath ? worktreeRoot(session.projectPath).catch(() => null) : null)
      if (root) await withWorktreeLock(root, async () => {
        recording.delete(agentId)
        removed += await prune(root, [agentId])
      })
    }
    db.delete(appState).where(eq(appState.key, `turn-revert-notice/${agentId}`)).run()
  }
  db.delete(turnSnapshots).where(condition).run()
  return removed
}
export async function pruneSessionTurnRefs(sessionLocalId: string): Promise<void> {
  const { agents } = await import('./db/schema')
  const rows = getDb().select().from(agents).where(eq(agents.sessionLocalId, sessionLocalId)).all()
  for (const agent of rows) {
    // Leftover refs must not make a session impossible to delete.
    try { await pruneTurnRefs({ agentLocalId: agent.localId }) }
    catch (error) { console.warn('[turn-snapshots] prune failed', error) }
  }
}
