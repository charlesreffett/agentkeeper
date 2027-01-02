import { t } from './translate'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual, promisify } from 'node:util'
import { z } from 'zod'
import type { RemoteCode, RemoteContext, RemoteDispatch, RemoteGitReply, RemoteGitRequest, RemoteReply, RemoteRequest } from '../shared/remote-assignment'
import { getActiveSession, interruptSession, listQueued, removeQueued, sendInput, startSession } from './agent'
import { writeFileAtomic } from './atomic-file'
import { bundleCommits, knownCommits, readChunk, releaseIncoming } from './git-bundles'
import { refreshAvailableModels } from './models'
import { modeAccess, withAccessCeiling } from './access-ceiling'
import { permissionModeFor, unrestrictedDelegation } from './permission-modes'
import { runtimePaths } from './runtime/environment'
import { getAssignment, type SessionAssignment } from './session-assignments'
import { getAgent, getSession } from './session-registry'
import { settingsStore } from './settings'
import { recentProjectsStore } from './store'
import { createWorktree, setWorktreeOwner, worktreeHead } from './worktrees'

const dispatchSchema = z.strictObject({
  id: z.string().uuid(), attemptId: z.string().uuid().optional(), workerSessionId: z.string().uuid(), parentSessionId: z.string().min(1).max(256),
  title: z.string().trim().min(1).max(256), assignment: z.string().trim().min(1).max(8000),
  projectId: z.string().regex(/^[a-f0-9]{64}$/), revision: z.string().regex(/^[a-f0-9]{40}([a-f0-9]{24})?$/),
  harnessId: z.enum(['claude-code', 'codex', 'opencode', 'stub']), model: z.string().min(1).max(256).optional(),
  permissionMode: z.string().min(1).max(128).nullable(), isolation: z.enum(['shared', 'worktree']),
  followUp: z.boolean(), allowDelegation: z.boolean(), route: z.array(z.string().min(1).max(128)).min(1).max(2),
})

// sessionAssignments requires a local parent and delivers results to that chat.
// Keep the same turn IDs and state transitions without inventing a local parent.
interface Inbound {
  linkId: string
  sourceId: string
  dispatch: RemoteDispatch
  status: SessionAssignment['status']
  result: string | null
  acknowledged?: boolean
  launched?: boolean
  worktreePath?: string
  code?: RemoteCode | 'failed'
}

const pending = (row: Inbound) => row.status === 'queued' || row.status === 'running'
let store: { file: string; rows: Inbound[] } | undefined

function records(): Inbound[] {
  // Local-only callers can query session metadata before runtime startup.
  let userData: string
  try { userData = runtimePaths().userData } catch { return [] }
  const file = path.join(userData, 'runtime', 'peers', 'workers.json')
  if (store?.file === file) return store.rows
  const rows: Inbound[] = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []
  let recovered = false
  for (const row of rows) {
    if (!pending(row)) continue
    const { workerSessionId, id } = row.dispatch
    if (row.status === 'queued' && listQueued(workerSessionId).some(message => message.id === id)) continue
    row.status = 'interrupted'
    row.result = t('errors.remoteWorker.restart')
    recovered = true
  }
  if (recovered) writeFileAtomic(file, JSON.stringify(rows))
  store = { file, rows }
  return rows
}

function save(row: Inbound, changes: Partial<Inbound>): void {
  const rows = records()
  if (!store || rows !== store.rows) throw new Error(t('errors.remoteWorker.storage'))
  const next = { ...row, ...changes }
  const index = rows.indexOf(row)
  const copy = rows.slice()
  copy[index < 0 ? rows.length : index] = next
  writeFileAtomic(store.file, JSON.stringify(copy))
  Object.assign(row, changes)
  if (index < 0) rows.push(row)
}

function latest(workerId: string): Inbound | undefined {
  const rows = records()
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!
    if (row.launched && row.dispatch.workerSessionId === workerId) return row
  }
}

export function activeWorkerCount(): number {
  return records().filter(pending).length
}

export function inboundAssignment(workerSessionId: string): RemoteDispatch | undefined {
  return latest(workerSessionId)?.dispatch
}

export function canLead(workerId: string): boolean {
  const row = latest(workerId)
  return !row || (pending(row) && row.dispatch.allowDelegation && row.dispatch.route.length < 2)
}

export function updateInboundAssignment(
  id: string | undefined, workerSessionId: string, status: SessionAssignment['status'], result: string | null = null,
): boolean {
  if (!id) return false
  const row = latest(workerSessionId)
  if (!row || row.dispatch.id !== id || !pending(row)) return false
  save(row, { status, result })
  return true
}

function bundleFile({ dispatch: { id, attemptId } }: Inbound): string {
  return path.join(runtimePaths().userData, 'runtime', 'peers', 'bundles', `${attemptId ?? id}.bundle`)
}

const captures = new Map<Inbound, Promise<void>>()

/** Freezes what the worker committed, so later edits cannot change it. */
function captureCode(row: Inbound): Promise<void> {
  if (row.code || !row.launched || !row.worktreePath || pending(row)) return Promise.resolve()
  let run = captures.get(row)
  if (!run) {
    run = bundleCommits(row.worktreePath, row.dispatch.revision, bundleFile(row))
      .catch(error => { console.error('[remote-workers] could not bundle commits', error); return 'failed' as const })
      .then(code => save(row, { code }))
      .finally(() => captures.delete(row))
    captures.set(row, run)
  }
  return run
}

async function codeFor(row: Inbound): Promise<RemoteReply['code']> {
  if (!row.launched || !row.worktreePath || pending(row)) return
  if (row.code) return row.code
  // Workers report mid-turn and may still commit before the turn ends.
  if (getActiveSession(row.dispatch.workerSessionId)?.turnMessage?.uuid === row.dispatch.id) return 'pending'
  // A large bundle must not outlast the parent's request.
  await Promise.race([captureCode(row), delay(2_000)])
  return row.code ?? 'pending'
}

export async function readWorkerCode(context: RemoteContext, request: Extract<RemoteGitRequest, { kind: 'download' }>): Promise<RemoteGitReply> {
  const { id, workerSessionId, attemptId, offset } = request
  const row = records().find(item => item.dispatch.id === id && item.dispatch.workerSessionId === workerSessionId && item.dispatch.attemptId === attemptId)
  if (!row || !owns(context, row) || !row.code || row.code === 'failed' || offset >= row.code.size) {
    return { id, error: t('errors.remoteWorker.code') }
  }
  try {
    return { id, data: (await readChunk(bundleFile(row), offset)).toString('base64') }
  } catch { return { id, error: t('errors.remoteWorker.code') } }
}

export function remoteProjectPath(projectId: string): string | undefined {
  return recentProjectsStore.list().find(project => createHash('sha256').update(project.path).digest('hex') === projectId)?.path
}

const git = promisify(execFile)
class Rejected extends Error {}

async function checkCheckout(cwd: string, revision: string, requireClean: boolean): Promise<void> {
  if (await worktreeHead(cwd) !== revision) throw new Rejected(t('errors.remoteWorker.revision'))
  // getStatus treats Git failures as an empty status. Here failures must block launch.
  if (requireClean && (await git('git', ['-C', cwd, 'status', '--porcelain', '-uall', '--ignore-submodules=none'])).stdout) {
    throw new Rejected(t('errors.remoteWorker.dirty'))
  }
}

function owns(context: RemoteContext, row: Inbound): boolean {
  return row.linkId === context.linkId && row.sourceId === context.source.peerId &&
    context.projects.some(project => project.id === row.dispatch.projectId)
}

function checkAccess(context: RemoteContext, row: Inbound): void {
  if (!pending(row) || !context.authorized() || !owns(context, row) || !settingsStore.get().sessionOrchestrationEnabled) {
    throw new Rejected(t('errors.remoteWorker.disabled'))
  }
}

function checkFollowUp(context: RemoteContext, d: RemoteDispatch, previous: Inbound | undefined): void {
  const original = previous?.dispatch
  if (!previous || !original || !owns(context, previous) || original.parentSessionId !== d.parentSessionId ||
      original.projectId !== d.projectId || original.revision !== d.revision || original.isolation !== d.isolation ||
      original.harnessId !== d.harnessId || original.model !== d.model || original.permissionMode !== d.permissionMode ||
      original.allowDelegation !== d.allowDelegation || !isDeepStrictEqual(original.route, d.route)) {
    throw new Rejected(t('errors.remoteWorker.followUp'))
  }
}

async function launch(context: RemoteContext, row: Inbound, previous: Inbound | undefined): Promise<void> {
  const d = row.dispatch
  const { id, workerSessionId, harnessId, revision, route } = d
  try {
    checkAccess(context, row)
    if (route.at(-1) !== context.source.peerId || route.includes(context.destination.peerId) ||
        new Set(route).size !== route.length || (route.length > 1 && d.allowDelegation)) {
      throw new Rejected(t('errors.remoteWorker.route'))
    }
    if (d.followUp) checkFollowUp(context, d, previous)
    const projectPath = remoteProjectPath(d.projectId)
    if (!projectPath) throw new Rejected(t('errors.remoteWorker.project'))
    // The destination owns the ceiling. Never trust a dispatch to select
    // its own access or allow a harness default to raise the grant.
    const access = context.access ?? 'full'
    let permissionMode: string | undefined
    if (access !== 'full') {
      const mode = harnessId === 'codex' ? (access === 'read' ? 'read-only' : 'workspace-write')
        : harnessId === 'claude-code' ? (access === 'read' ? 'plan' : 'acceptEdits') : null
      if (!mode || d.allowDelegation) throw new Rejected(t('errors.remoteWorker.permission'))
      permissionMode = await permissionModeFor(harnessId, mode)
      if (modeAccess(harnessId, permissionMode) !== access) throw new Rejected(t('errors.remoteWorker.permission'))
    } else {
      if (harnessId === 'stub' ? process.env.AGENTKEEPER_STUB_HARNESS !== '1' || d.permissionMode !== 'bypassPermissions'
        : !(await unrestrictedDelegation(harnessId, d.permissionMode))) {
        throw new Rejected(t('errors.remoteWorker.permission'))
      }
      permissionMode = harnessId === 'stub' ? 'bypassPermissions' : await permissionModeFor(harnessId, d.permissionMode)
    }
    const target = await refreshAvailableModels(harnessId)
    if (target.harnessId !== harnessId || target.status !== 'ready' || !target.models.length ||
        (d.model && !target.models.some(model => model.value === d.model))) {
      throw new Rejected(t('errors.remoteWorker.harness'))
    }
    if (!d.followUp && (getSession(workerSessionId) || getAgent(workerSessionId))) {
      throw new Rejected(t('errors.remoteWorker.worker'))
    }
    let worktreePath = previous?.worktreePath
    if (!d.followUp && d.isolation === 'worktree') {
      if (!(await knownCommits(projectPath, [revision])).length) throw new Rejected(t('errors.remoteWorker.missing'))
      checkAccess(context, row)
      const wt = await createWorktree(projectPath, {
        baseRef: revision, branchRequest: `agentkeeper/delegate-${workerSessionId.slice(0, 8)}`, skipSetup: true,
      })
      worktreePath = wt.path
      setWorktreeOwner(worktreePath, workerSessionId)
      await releaseIncoming(projectPath, revision)
    }
    if (d.followUp && worktreePath) {
      // The worker's own commits moved this checkout. Keep the last result
      // separate from what the follow-up adds.
      await worktreeHead(worktreePath)
      await captureCode(previous!)
    } else await checkCheckout(worktreePath ?? projectPath, revision, true)
    checkAccess(context, row)
    const session = getSession(workerSessionId)
    if (d.followUp) {
      if (!session || session.projectPath !== projectPath || (session.worktreePath ?? undefined) !== worktreePath ||
          session.harnessId !== harnessId || session.permissionMode !== permissionMode ||
          (d.model && session.model !== d.model)) throw new Rejected(t('errors.remoteWorker.changed'))
    } else if (session || getAgent(workerSessionId)) throw new Rejected(t('errors.remoteWorker.worker'))

    // i18n-ignore: model-facing commit instructions
    let returning = worktreePath ? 'Commit any file changes in this worktree. AgentKeeper sends the commits to the parent, so do not push. Uncommitted files stay on this machine.\n\n' : ''
    // i18n-ignore: model-facing commit instructions
    if (worktreePath && d.allowDelegation) returning += 'To pass on commits from your own workers, merge the code.ref shown by assignment_results into this worktree.\n\n'
    // i18n-ignore: model-facing reporting instructions
    const brief = `AgentKeeper assignment ${id} from the parent chat.\n\n${d.assignment}\n\n${returning}Before ending this turn, call the AgentKeeper report_assignment tool with ID ${id}, an outcome of completed or blocked, and a concise result with evidence. Then give your usual reply in this chat.`
    save(row, { launched: true, worktreePath })
    if (d.followUp) await sendInput(workerSessionId, brief, undefined, { inputUuid: id })
    else await startSession({
      localId: workerSessionId, projectPath, worktreePath, initialPrompt: brief, harnessId, model: d.model, permissionMode,
    }, { title: `[${context.source.host} → ${context.destination.host}] ${d.title}`, inputUuid: id })
  } catch (error) {
    if (pending(row)) save(row, {
      status: row.launched ? 'failed' : 'not_started',
      result: error instanceof Rejected ? error.message : t('errors.remoteWorker.launch'),
    })
  }
}

const launching = new Map<string, Promise<void>>()

async function cancel(row: Inbound): Promise<void> {
  const { id, workerSessionId } = row.dispatch
  if (listQueued(workerSessionId).some(message => message.id === id)) {
    await removeQueued(id)
  } else {
    const active = getActiveSession(workerSessionId)
    if (!active || (active.turnMessage && active.turnMessage.uuid !== id) || !(await interruptSession(workerSessionId))) return
  }
  updateInboundAssignment(id, workerSessionId, 'interrupted', t('errors.remoteWorker.canceled'))
}

export async function handleRemoteRequest(context: RemoteContext, request: RemoteRequest): Promise<RemoteReply> {
  const { id, workerSessionId, attemptId } = request.kind === 'dispatch' ? request.dispatch : request
  const unknown: RemoteReply = { id, workerSessionId, status: 'unknown', result: null }
  if (!context.authorized()) return unknown
  const rows = records()
  let row = rows.find(item => item.dispatch.id === id && item.dispatch.workerSessionId === workerSessionId && item.dispatch.attemptId === attemptId)
  if (row && !owns(context, row)) return unknown
  if (request.kind === 'dispatch') {
    const parsed = dispatchSchema.safeParse(request.dispatch)
    if (!parsed.success || !context.projects.some(project => project.id === request.dispatch.projectId)) {
      return row ? unknown : { ...unknown, status: 'not_started', result: t('errors.remoteWorker.invalid') }
    }
    if (parsed.data.model === undefined) delete parsed.data.model
    if (row && !isDeepStrictEqual(row.dispatch, parsed.data)) return unknown
    if (!row) {
      // A retry gets a fresh worker ID or, on follow-up, attempt ID. Preserve
      // the old response so a delayed dispatch cannot start the old worker.
      const attempts = rows.filter(item => item.dispatch.id === id)
      if (attempts.some(item => !owns(context, item) || item.dispatch.parentSessionId !== parsed.data.parentSessionId ||
          item.status !== 'not_started')) return unknown
      const previous = latest(workerSessionId)
      if (getAssignment(id) || (previous && !parsed.data.followUp) ||
          rows.some(item => item.dispatch.workerSessionId === workerSessionId && pending(item))) {
        return { ...unknown, status: 'not_started', result: t('errors.remoteWorker.busy') }
      }
      row = { linkId: context.linkId, sourceId: context.source.peerId, dispatch: parsed.data, status: 'queued', result: null }
      // Reserve both IDs durably before the first asynchronous check.
      save(row, {})
      const current = row
      launching.set(id, withAccessCeiling(context.access ?? 'full', () => launch(context, current, previous)).finally(() => launching.delete(id)))
    }
  }
  if (!row) return unknown
  // During preparation the durable reservation is the only work to stop.
  // checkAccess rechecks it immediately before creating a worktree or sending input.
  if (request.kind === 'cancel' && pending(row) && !row.launched) {
    save(row, { status: 'interrupted', result: t('errors.remoteWorker.before') })
  }
  if (pending(row)) await launching.get(id)
  if (!context.authorized() || !owns(context, row)) return unknown
  if (request.kind === 'cancel' && pending(row)) await cancel(row)
  if (request.kind === 'ack' && !pending(row) && !row.acknowledged) {
    save(row, { acknowledged: true })
    fs.rmSync(bundleFile(row), { force: true })
  }
  const code = request.kind === 'ack' ? undefined : await codeFor(row)
  return context.authorized() ? { id, workerSessionId, status: row.status, result: row.result, ...(code && { code }) } : unknown
}
