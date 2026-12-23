import { terminalWorkspaces } from './session-ownership'
import { previewCleanupFiles } from './cleanup-file-preview'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { promisify } from 'node:util'
import { BrowserWindow, Notification } from 'electron'
import { appWebContents } from './app-web-contents'
import { desc, eq, inArray } from 'drizzle-orm'
import {
  IPC_CHANNELS,
  isGeneralProject,
  type CleanupOptions,
  type CleanupOffer,
  type CleanupPlan,
  type CleanupPlanSession,
  type CleanupProgressEvent,
  type CleanupReport,
  type CleanupRunStatus,
  type CleanupRunSummary,
  type CleanupScope,
  type CleanupWorktreeReport,
  type ManagedWorktree,
  type WorktreeEvaluation,
  type WorktreeSafetyReasonCode,
} from '../shared/ipc-contract'
import { getDb, getRawSqlite } from './db/index'
import { pruneTurnRefs } from './cleanup-artifacts'
import { cleanupRuns, sessionAssignments } from './db/schema'
import * as registry from './session-registry'
import {
  forgetSessionApprovals,
  getActiveSessionsBySessionLocalId,
  interruptSession,
  listLiveWorkspaceUsers,
  listUsageLimitHolds,
  terminateSession,
} from './agent'
import { disposeAgencyRuntime, listBusyAgencyRuntimes } from './orchestrator'
import { liveRunsIn, stopServersIn } from './project-actions'
import { approvalBroker } from './approvals'
import { getPlan, listPlans, planSessionIds } from './plans'
import {
  canonicalPath,
  getWorktreeRecord,
  listWorktreeRecords,
  listWorktrees,
  markWorktreeArchived,
  markWorktreeRemoved,
  reconcileWorktrees,
  removeWorktree,
} from './worktrees'
import { evaluateWorktree, isInsidePath, samePath, type SafetyDeps, type WorkspaceUser } from './worktree-safety'
import { recentProjectsStore } from './store'
import { settingsStore } from './settings'
import { t } from './translate'

const exec = promisify(execFile)

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, maxBuffer: 10 * 1024 * 1024 })
  return stdout
}

/** Removing with --force only discards these; it never overrides ownership,
 *  liveness, or the main checkout. */
const FORCEABLE: ReadonlySet<WorktreeSafetyReasonCode> = new Set(['uncommitted-changes', 'untracked-files'])

const STALE_AFTER_MS = 14 * 24 * 60 * 60 * 1000
const cleanupOffers = new Map<string, CleanupOffer>()

export function listCleanupOffers(): CleanupOffer[] {
  return [...cleanupOffers.values()]
}

export function dismissCleanupOffer(id: string): void {
  cleanupOffers.delete(id)
}

async function offerCleanup(
  trigger: CleanupOffer['trigger'],
  reference: string,
  title: string,
  matchSession: (projectPath: string, session: ReturnType<typeof registry.listSessions>[number]) => boolean,
  matchPlan: (projectPath: string, plan: Awaited<ReturnType<typeof listPlans>>[number]) => boolean,
): Promise<void> {
  const mode = settingsStore.get().taskCleanupTrigger
  if (mode === 'off') return
  for (const project of recentProjectsStore.list()) {
    const plans = await listPlans(project.path)
    const plan = plans.find((p) => p.status !== 'complete' && matchPlan(project.path, p))
    const session = registry.listSessions(project.path).find((s) => matchSession(project.path, s))
    const scope: CleanupScope | null = plan
      ? { kind: 'plan', id: plan.id, projectPath: project.path }
      : session ? { kind: 'session', id: session.localId } : null
    if (!scope) continue
    const id = `${trigger}:${reference}:${project.path}`
    if (cleanupOffers.has(id)) continue
    const offer: CleanupOffer = { id, trigger, reference, title, scope, projectPath: project.path, createdAt: Date.now() }
    cleanupOffers.set(id, offer)
    send(IPC_CHANNELS.taskCleanupOffer, offer)
    if (mode === 'ask' && ['all', 'notification-only'].includes(settingsStore.get().notifications) && Notification.isSupported()) {
      const notification = new Notification({ title: 'AgentKeeper', body: title }) // i18n-ignore: product name; body is localized above
      notification.on('click', () => {
        BrowserWindow.getAllWindows()[0]?.show()
        send(IPC_CHANNELS.taskCleanupOffer, offer)
      })
      notification.show()
    }
    if (mode === 'automatic') {
      void executeCleanup(scope).catch((error) => console.error('[task-cleanup] automatic cleanup failed:', error))
    }
  }
}

export async function onPullRequestMerged(pr: MergedPullRequest): Promise<void> {
  noteMergedPullRequest(pr)
  await offerCleanup('pull-request-merged', `${pr.repo}#${pr.number}`, t('projectActions.cleanup.prMergedOffer', { number: pr.number }),
    (projectPath, session) => projectRepositories(projectPath).includes(pr.repo.toLowerCase())
      && session.worktreePath != null && getWorktreeRecord(session.worktreePath)?.branch === pr.headBranch,
    (projectPath, plan) => projectRepositories(projectPath).includes(pr.repo.toLowerCase()) && plan.sessionIds.some((id) => {
      const session = registry.getSession(id)
      return session?.worktreePath != null && getWorktreeRecord(session.worktreePath)?.branch === pr.headBranch
    }))
}

export async function onWorkItemStatusChanged(item: { workItemId: string; statusCategory: string }): Promise<void> {
  if (item.statusCategory !== 'done') return
  await offerCleanup('work-item-done', item.workItemId, t('projectActions.cleanup.workItemDoneOffer', { id: item.workItemId }),
    (_projectPath, session) => session.workItem?.sourceId === 'jira' && session.workItem.itemId === item.workItemId,
    (_projectPath, plan) => plan.workItem?.sourceId === 'jira' && plan.workItem.itemId === item.workItemId)
}

// ─── Merged pull requests reported by providers ─────────────────────────────

interface MergedPullRequest {
  repo: string
  number: number
  headBranch: string
  baseBranch: string
  headSha: string
}

const mergedPullRequests = new Map<string, MergedPullRequest>()

export function noteMergedPullRequest(pr: MergedPullRequest): void {
  mergedPullRequests.set(`${pr.repo.toLowerCase()}#${pr.headBranch}`, pr)
}

function projectRepositories(projectPath: string): string[] {
  const project = recentProjectsStore.list().find((p) => samePath(p.path, projectPath))
  return (project?.remotes ?? [])
    .map((r) => r.repository?.toLowerCase())
    .filter((r): r is string => !!r)
}

function pullRequestMerged(projectPath: string, branch: string, head: string | null): boolean {
  for (const repo of projectRepositories(projectPath)) {
    const pr = mergedPullRequests.get(`${repo}#${branch}`)
    // A newer commit on the branch is work the merged PR did not include.
    if (pr && head && pr.headSha === head) return true
  }
  return false
}

// ─── Who is using a folder ──────────────────────────────────────────────────

function sessionFolder(sessionLocalId: string): string | null {
  const session = registry.getSession(sessionLocalId)
  return session?.worktreePath ?? session?.projectPath ?? null
}

function usersOf(worktreePath: string): WorkspaceUser[] {
  const users: WorkspaceUser[] = []
  // Stopping a chat cannot stop a CLI, so it must also block its own task cleanup.
  for (const [id, cwd] of terminalWorkspaces()) {
    if (isInsidePath(worktreePath, cwd)) users.push({ kind: 'live-session', id, sessionLocalId: null })
  }
  for (const agent of listLiveWorkspaceUsers()) {
    if (!agent.cwd || !isInsidePath(worktreePath, agent.cwd)) continue
    users.push({
      kind: agent.parked ? 'parked-session' : 'live-session',
      id: agent.agentLocalId,
      sessionLocalId: agent.sessionLocalId,
      label: registry.getSession(agent.sessionLocalId)?.title ?? undefined,
    })
  }
  for (const runtime of listBusyAgencyRuntimes()) {
    if (!runtime.worktreePath || !isInsidePath(worktreePath, runtime.worktreePath)) continue
    users.push({ kind: 'agency-runtime', id: runtime.instanceId, sessionLocalId: runtime.instanceId })
  }
  for (const run of liveRunsIn(worktreePath)) {
    users.push({ kind: 'running-action', id: run.id, sessionLocalId: null, actionKind: run.kind, label: run.actionId })
  }
  for (const approval of approvalBroker.listPending()) {
    const folder = sessionFolder(approval.sessionLocalId)
    if (!folder || !isInsidePath(worktreePath, folder)) continue
    users.push({ kind: 'pending-approval', id: approval.id, sessionLocalId: approval.sessionLocalId })
  }
  return users
}

export const safetyDeps: SafetyDeps = {
  getRecord: getWorktreeRecord,
  usersOf,
  pullRequestMerged,
}

// ─── Planning (dry run) ─────────────────────────────────────────────────────

function isLive(sessionLocalId: string): boolean {
  if (getActiveSessionsBySessionLocalId(sessionLocalId).length > 0) return true
  return listUsageLimitHolds().some((hold) =>
    hold.sessionId === sessionLocalId || registry.getAgent(hold.agentLocalId)?.sessionLocalId === sessionLocalId)
}

function describeSession(localId: string): CleanupPlanSession | null {
  const session = registry.getSession(localId)
  if (!session) return null
  const active = new Map(getActiveSessionsBySessionLocalId(localId).map((a) => [a.agentLocalId, a.status]))
  return {
    localId,
    title: session.title,
    agencyName: session.agencyName,
    live: isLive(localId),
    agents: registry.listAgentsBySession(localId).map((agent) => ({
      agentLocalId: agent.localId,
      label: agent.roleName ?? agent.roleId ?? session.title ?? localId,
      status: active.get(agent.localId) ?? agent.status,
    })),
  }
}

interface ResolvedScope {
  projectPath: string | null
  sessionIds: string[]
  worktreePaths: string[]
  planId: string | null
}

async function resolveScope(scope: CleanupScope): Promise<ResolvedScope> {
  if (scope.kind === 'worktrees') {
    const paths = new Set(scope.paths.map(canonicalPath))
    // Manager cleanup may close idle sessions associated with the chosen
    // folders. Live or parked sessions remain outside the scope and block
    // removal in the safety evaluator.
    const sessionIds = registry.listSessions(scope.projectPath)
      .filter((session) => session.worktreePath && paths.has(canonicalPath(session.worktreePath)) && !isLive(session.localId))
      .map((session) => session.localId)
    return { projectPath: scope.projectPath, sessionIds, worktreePaths: [...paths], planId: null }
  }
  if (scope.kind === 'plan') {
    const plan = await getPlan(scope.projectPath, scope.id)
    if (!plan) throw new Error(t('errors.taskCleanup.planNotFound', { id: scope.id }))
    const sessionIds = planSessionIds(scope.id)
    return {
      projectPath: scope.projectPath,
      sessionIds,
      worktreePaths: worktreesOfSessions(sessionIds),
      planId: scope.id,
    }
  }
  // A session id may name an agent; cleanup works on whole sessions.
  const agent = registry.getAgent(scope.id)
  const localId = registry.getSession(scope.id) ? scope.id : (agent?.sessionLocalId ?? scope.id)
  const session = registry.getSession(localId)
  if (!session) throw new Error(t('errors.taskCleanup.sessionNotFound', { id: scope.id }))
  return {
    projectPath: session.projectPath,
    sessionIds: [localId],
    worktreePaths: worktreesOfSessions([localId]),
    planId: null,
  }
}

function worktreesOfSessions(sessionIds: string[]): string[] {
  const paths = new Map<string, string>()
  for (const id of sessionIds) {
    const session = registry.getSession(id)
    if (!session?.worktreePath) continue
    if (session.projectPath && samePath(session.worktreePath, session.projectPath)) continue
    paths.set(canonicalPath(session.worktreePath), session.worktreePath)
  }
  return [...paths.values()]
}

function evaluationOptions(sessionIds: string[]) {
  return { stoppingSessions: new Set(sessionIds), stopsServers: true, archiveUnmerged: true }
}


async function collectEvidence(resolved: ResolvedScope): Promise<NonNullable<CleanupReport['evidence']>> {
  const sqlite = getRawSqlite()
  const hasNotes = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name = 'review_notes'").get()
  const feedback = hasNotes ? resolved.worktreePaths.flatMap(path =>
    sqlite.prepare('SELECT * FROM review_notes WHERE worktree_path = ?').all(canonicalPath(path))) : []
  const workers = resolved.sessionIds.length ? getDb().select().from(sessionAssignments)
    .where(inArray(sessionAssignments.parentSessionId, resolved.sessionIds)).all() : []
  const artifacts = []
  for (const path of resolved.worktreePaths) {
    const ids = registry.listSessions(resolved.projectPath)
      .filter(s => samePath(s.worktreePath, path))
      .flatMap(s => registry.listAgentsBySession(s.localId).map(a => a.localId))
    const turnRefs = []
    for (const id of ids) {
      if (resolved.projectPath) turnRefs.push(...(await git(resolved.projectPath,
        ['for-each-ref', '--format=%(refname)', `refs/agentkeeper/turns/${id}/`])).trim().split('\n').filter(Boolean))
    }
    const inventory = await previewCleanupFiles(path, ['ls-files', '-z', '--others', '--exclude-standard'])
    const ignored = await previewCleanupFiles(path, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard'])
    const modified = await previewCleanupFiles(path, ['ls-files', '-z', '--modified', '--deleted'])
    artifacts.push({ path, turnRefs, files: [...inventory.files, ...ignored.files, ...modified.files],
      fileCount: inventory.fileCount + ignored.fileCount + modified.fileCount,
      error: [inventory.error, ignored.error, modified.error].filter(Boolean).join(' ') || undefined })

  }
  return { feedback: feedback as NonNullable<CleanupReport['evidence']>['feedback'], workers, artifacts }
}

export async function previewCleanup(scope: CleanupScope): Promise<CleanupPlan> {
  const resolved = await resolveScope(scope)
  if (resolved.projectPath && !isGeneralProject(resolved.projectPath)) await reconcileWorktrees(resolved.projectPath)
  const worktrees: WorktreeEvaluation[] = []
  for (const wt of resolved.worktreePaths) {
    worktrees.push(await evaluateWorktree(wt, safetyDeps, evaluationOptions(resolved.sessionIds)))
  }
  return {
    scope,
    projectPath: resolved.projectPath,
    sessions: resolved.sessionIds.map(describeSession).filter((s): s is CleanupPlanSession => !!s),
    worktrees,
    planId: resolved.planId,
    generatedAt: Date.now(),
    evidence: await collectEvidence(resolved),
  }
}

// ─── Execution ──────────────────────────────────────────────────────────────

function send(channel: string, payload: unknown): void {
  for (const wc of appWebContents()) {
    if (!wc.isDestroyed()) wc.send(channel, payload)
  }
}

function progress(event: CleanupProgressEvent): void {
  send(IPC_CHANNELS.taskCleanupProgress, event)
}

interface RunState {
  id: string
  scope: CleanupScope
  options: CleanupOptions
  journal: string[]
  report: CleanupReport
}

function persist(state: RunState, status: CleanupRunStatus): void {
  state.report.status = status
  getDb().update(cleanupRuns).set({
    status,
    journal: JSON.stringify(state.journal),
    report: JSON.stringify(state.report),
    ...(status === 'running' ? {} : { endedAt: state.report.endedAt ?? Date.now() }),
  }).where(eq(cleanupRuns.id, state.id)).run()
}

function journalled(state: RunState, key: string): boolean {
  return state.journal.includes(key)
}

function journalCount(state: RunState, key: string): number | null {
  const entry = state.journal.find((value) => value.startsWith(`${key}=`))
  return entry === undefined ? null : Number(entry.slice(key.length + 1))
}

function journal(state: RunState, key: string): void {
  if (!state.journal.includes(key)) state.journal.push(key)
  persist(state, 'running')
}

/** Paths being cleaned right now, so two runs never race on one worktree. */
const inFlight = new Set<string>()

async function stopSession(localId: string): Promise<void> {
  const session = registry.getSession(localId)
  if (session?.agencyId) {
    await disposeAgencyRuntime(localId, t('errors.taskCleanup.agencyStopped'))
  } else {
    const running = getActiveSessionsBySessionLocalId(localId).some((a) => a.status === 'running' || a.status === 'starting')
    if (running) await interruptSession(localId)
    await terminateSession(localId)
  }
  // Pending prompts belong to agents that no longer exist.
  forgetSessionApprovals(localId)
}

async function createArchiveTag(projectPath: string, tag: string, head: string): Promise<string> {
  for (let n = 0; n < 100; n++) {
    const name = n === 0 ? tag : `${tag}-${head.slice(0, 7)}${n > 1 ? `-${n}` : ''}`
    let existing: string | null = null
    try {
      existing = (await git(projectPath, ['rev-parse', '--verify', '--quiet', `refs/tags/${name}^{commit}`])).trim() // i18n-ignore: git revspec
    } catch { /* free */ }
    if (existing === head) return name
    if (existing) continue
    await git(projectPath, ['tag', name, head])
    return name
  }
  throw new Error(t('errors.taskCleanup.noFreeArchiveTag', { tag }))
}

async function finishRemovedWorktree(state: RunState, projectPath: string, worktreePath: string): Promise<Pick<CleanupWorktreeReport, 'prunedTurnRefs' | 'archivedReviewNotes'>> {
  const sessions = registry.listSessions(projectPath)
    .filter((session) => samePath(session.worktreePath, worktreePath))
  const agentIds = sessions.flatMap((session) => registry.listAgentsBySession(session.localId).map((agent) => agent.localId))
  const refKey = `prune-refs:${worktreePath}`
  let prunedTurnRefs = journalCount(state, refKey)
  if (prunedTurnRefs === null) {
    prunedTurnRefs = await pruneTurnRefs(projectPath, agentIds)
    journal(state, `${refKey}=${prunedTurnRefs}`)
  }
  return { prunedTurnRefs, archivedReviewNotes: 0 }
}

async function cleanWorktree(
  state: RunState,
  projectPath: string,
  worktreePath: string,
  sessionIds: string[],
): Promise<CleanupWorktreeReport> {
  const key = canonicalPath(worktreePath)
  const base: CleanupWorktreeReport = {
    path: key, branch: null, outcome: 'kept', archiveTag: null, tagPushed: false, forced: false, reasons: [],
  }
  if (state.options.skipPaths?.some((p) => samePath(p, key))) return { ...base, outcome: 'skipped' }
  if (journalled(state, `remove:${key}`)) {
    if (await fs.access(key).then(() => true, () => false)) {
      return { ...base, outcome: 'kept', error: t('errors.taskCleanup.pathReused') }
    }
    return {
      ...base, outcome: 'removed', branch: getWorktreeRecord(key)?.branch ?? null,
      ...await finishRemovedWorktree(state, projectPath, key),
    }
  }
  if (inFlight.has(key)) return { ...base, outcome: 'skipped', error: t('errors.taskCleanup.alreadyCleaning') }
  inFlight.add(key)
  try {
    const evaluation = await evaluateWorktree(key, safetyDeps, evaluationOptions(sessionIds))
    const report: CleanupWorktreeReport = { ...base, branch: evaluation.branch, reasons: evaluation.reasons }

    // An earlier attempt got as far as deleting the folder.
    if (!evaluation.exists && evaluation.owned) {
      await git(projectPath, ['worktree', 'prune']).catch(() => '')
      markWorktreeRemoved(key)
      journal(state, `remove:${key}`)
      return { ...report, outcome: 'removed', reasons: [], ...await finishRemovedWorktree(state, projectPath, key) }
    }
    if (evaluation.reasons.some((r) => r.code === 'already-removed')) {
      return { ...report, outcome: 'removed', reasons: [], ...await finishRemovedWorktree(state, projectPath, key) }
    }

    const forceRequested = state.options.forcePaths?.some((p) => samePath(p, key)) ?? false
    const blockers = evaluation.reasons
    const forced = forceRequested && blockers.length > 0 && blockers.every((r) => FORCEABLE.has(r.code))
    if (blockers.length > 0 && !forced) return report

    if (evaluation.merge === 'unmerged' && evaluation.head) {
      progress({ runId: state.id, step: 'archive', path: key, state: 'started' })
      const done = state.journal.find((j) => j.startsWith(`tag:${key}=`))
      const tag = done ? done.slice(`tag:${key}=`.length) : await createArchiveTag(projectPath, evaluation.archiveTag!, evaluation.head)
      markWorktreeArchived(key, tag)
      if (!done) journal(state, `tag:${key}=${tag}`)
      report.archiveTag = tag
      progress({ runId: state.id, step: 'archive', path: key, state: 'finished', message: tag })
      if (state.options.pushArchiveTags) {
        if (journalled(state, `push:${key}`)) {
          report.tagPushed = true
        } else {
          progress({ runId: state.id, step: 'push-tag', path: key, state: 'started' })
          try {
            await git(projectPath, ['push', 'origin', `refs/tags/${tag}`])
            report.tagPushed = true
            journal(state, `push:${key}`)
            progress({ runId: state.id, step: 'push-tag', path: key, state: 'finished' })
          } catch (err) {
            // The tag is still local; a failed push never blocks removal.
            report.error = err instanceof Error ? err.message : String(err)
            progress({ runId: state.id, step: 'push-tag', path: key, state: 'failed', message: report.error })
          }
        }
      }
    } else if (evaluation.merge === 'archived') {
      report.archiveTag = evaluation.archiveTag
    }

    progress({ runId: state.id, step: 'remove', path: key, state: 'started' })
    let cleanup: CleanupWorktreeReport['cleanup']
    try {
      const result = await removeWorktree(projectPath, key, { force: forced })
      if (!result.removed) {
        progress({ runId: state.id, step: 'remove', path: key, state: 'failed' })
        return { ...report, outcome: 'kept', cleanup: result.cleanup, error: t('errors.taskCleanup.cleanupActionFailed') }
      }
      cleanup = result.cleanup
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      progress({ runId: state.id, step: 'remove', path: key, state: 'failed', message })
      return { ...report, outcome: 'failed', error: message }
    }
    journal(state, `remove:${key}`)
    progress({ runId: state.id, step: 'remove', path: key, state: 'finished' })
    return {
      ...report,
      outcome: 'removed',
      forced,
      reasons: forced ? blockers : [],
      ...await finishRemovedWorktree(state, projectPath, key),
      ...(cleanup ? { cleanup } : {}),
    }
  } finally {
    inFlight.delete(key)
  }
}

async function runCleanup(state: RunState): Promise<CleanupReport> {
  state.report.error = undefined
  state.report.endedAt = null
  persist(state, 'running')
  try {
    const resolved = await resolveScope(state.scope)
    const projectPath = resolved.projectPath

    progress({ runId: state.id, step: 'stop-sessions', state: 'started' })
    for (const id of resolved.sessionIds) {
      if (journalled(state, `stop:${id}`)) continue
      const wasLive = isLive(id)
      await stopSession(id)
      if (wasLive) state.report.stoppedSessions.push(id)
      journal(state, `stop:${id}`)
    }
    progress({ runId: state.id, step: 'stop-sessions', state: 'finished' })

    state.report.worktrees = []
    if (projectPath && !isGeneralProject(projectPath)) {
      for (const wt of resolved.worktreePaths) {
        const preflight = await evaluateWorktree(wt, safetyDeps, evaluationOptions(resolved.sessionIds))
        if (preflight.safe) await stopServersIn(wt)
        state.report.worktrees.push(await cleanWorktree(state, projectPath, wt, resolved.sessionIds))
        persist(state, 'running')
      }
    }

    state.report.endedAt = Date.now()
    persist(state, 'completed')
    progress({ runId: state.id, step: 'done', state: 'finished' })
  } catch (err) {
    state.report.error = err instanceof Error ? err.message : String(err)
    state.report.endedAt = Date.now()
    persist(state, 'interrupted')
    progress({ runId: state.id, step: 'done', state: 'failed', message: state.report.error })
  }
  return state.report
}

export async function executeCleanup(scope: CleanupScope, options: CleanupOptions = {}): Promise<CleanupReport> {
  const resolved = await resolveScope(scope)
  const now = Date.now()
  const state: RunState = {
    id: randomUUID(),
    scope,
    options,
    journal: [],
    report: {
      handoff: options.handoff ?? { changes: '', checks: t('projectActions.cleanupEvidence.notRecorded'), unresolvedDecisions: t('projectActions.cleanupEvidence.defaultDecision'), nextAction: t('projectActions.cleanupEvidence.defaultAction') },
      evidence: await collectEvidence(resolved),
      runId: '',
      scope,
      status: 'running',
      stoppedSessions: [],
      worktrees: [],
      planCompleted: null,
      startedAt: now,
      endedAt: null,
    },
  }
  state.report.runId = state.id
  getDb().insert(cleanupRuns).values({
    id: state.id,
    scopeKind: scope.kind,
    scopeId: scope.kind === 'worktrees' ? scope.projectPath : scope.id,
    projectPath: resolved.projectPath,
    status: 'running',
    plan: JSON.stringify(scope),
    options: JSON.stringify(options),
    journal: '[]',
    report: JSON.stringify(state.report),
    startedAt: now,
  }).run()
  return runCleanup(state)
}

function rowToState(row: typeof cleanupRuns.$inferSelect): RunState {
  const scope = JSON.parse(row.plan) as CleanupScope
  const report = row.report ? (JSON.parse(row.report) as CleanupReport) : null
  return {
    id: row.id,
    scope,
    options: JSON.parse(row.options) as CleanupOptions,
    journal: JSON.parse(row.journal) as string[],
    report: report ?? {
      runId: row.id, scope, status: 'running', stoppedSessions: [], worktrees: [], planCompleted: null,
      startedAt: row.startedAt, endedAt: null,
    },
  }
}

/** A cleanup the user confirmed but the app quit or crashed during is
 *  finished at the next launch. Every step re-checks safety first, so
 *  nothing that became unsafe in between is removed. */
export async function resumeInterruptedCleanups(): Promise<CleanupReport[]> {
  const rows = getDb().select().from(cleanupRuns)
    .where(inArray(cleanupRuns.status, ['running', 'interrupted'])).all()
  const reports: CleanupReport[] = []
  for (const row of rows) {
    const state = rowToState(row)
    console.info('[task-cleanup] resuming interrupted run', row.id)
    reports.push(await runCleanup(state))
  }
  return reports
}

export function listCleanupRuns(limit = 50): CleanupRunSummary[] {
  return getDb().select().from(cleanupRuns).orderBy(desc(cleanupRuns.startedAt)).limit(limit).all().map((row) => ({
    id: row.id,
    scope: JSON.parse(row.plan) as CleanupScope,
    projectPath: row.projectPath,
    status: row.status as CleanupRunStatus,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    report: row.report ? (JSON.parse(row.report) as CleanupReport) : null,
  }))
}

// ─── Settings → Worktrees ───────────────────────────────────────────────────

async function lastCommitAt(worktreePath: string): Promise<number | null> {
  try {
    const out = (await git(worktreePath, ['log', '-1', '--format=%ct'])).trim()
    return out ? Number(out) * 1000 : null
  } catch {
    return null
  }
}

export async function listManagedWorktrees(projectPath: string): Promise<ManagedWorktree[]> {
  if (isGeneralProject(projectPath)) return []
  await reconcileWorktrees(projectPath)
  const main = canonicalPath(projectPath)
  const listed = (await listWorktrees(projectPath)).map((wt) => canonicalPath(wt.path)).filter((p) => p !== main)
  const known = new Set(listed)
  // Historical rows stay visible so owners and archive tags remain findable.
  const extra = listWorktreeRecords(projectPath).filter((r) => !known.has(r.path)).map((r) => r.path)
  const sessionsByPath = new Map<string, Array<{ title: string | null; lastActivityAt: number; localId: string }>>()
  for (const s of registry.listSessions(projectPath)) {
    if (!s.worktreePath) continue
    const k = canonicalPath(s.worktreePath)
    const list = sessionsByPath.get(k) ?? []
    list.push({ title: s.title, lastActivityAt: s.lastActivityAt, localId: s.localId })
    sessionsByPath.set(k, list)
  }
  const now = Date.now()
  const result: ManagedWorktree[] = []
  for (const wt of [...listed, ...extra]) {
    const evaluation = await evaluateWorktree(wt, safetyDeps)
    const users = sessionsByPath.get(wt) ?? []
    const owner = users.find((u) => u.localId === evaluation.createdBySession)
      ?? (evaluation.createdBySession ? { title: registry.getSession(evaluation.createdBySession)?.title ?? null } : null)
    const commitAt = evaluation.exists ? await lastCommitAt(wt) : null
    const lastActivityAt = Math.max(commitAt ?? 0, ...users.map((u) => u.lastActivityAt)) || null
    result.push({
      ...evaluation,
      ownerTitle: owner?.title ?? null,
      lastActivityAt,
      stale: evaluation.exists && lastActivityAt !== null && now - lastActivityAt > STALE_AFTER_MS,
    })
  }
  return result
}
