import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { canonicalPath } from './canonical-path'
import { promisify } from 'node:util'
import { appWebContents } from './app-web-contents'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { getDb } from './db/index'
import { actionRuns as runsTable, worktreePorts as portsTable, appState } from './db/schema'
import { killPty, spawnPty, writeToPtyTab } from './terminal'
import {
  invalidateProjectConfig,
  loadProjectConfig,
  resolveActionCwd,
  writeProjectConfigFile,
  type LoadedProjectConfig,
} from './project-config'
import { TrustRequiredError, revokeTrust, trustConfig, trustStateOf } from './project-trust'
import { t } from './translate'
import {
  IPC_CHANNELS,
  type ActionRun,
  type BrowserEvidence,
  type ActionRunStatus,
  type ActionRunTrigger,
  type LifecycleReport,
  type ProjectActionNotice,
  type ProjectActionsState,
  type SaveProjectConfigResult,
} from '../shared/ipc-contract'
import type { ActionLifecycleEvent, ResolvedProjectAction } from '../shared/project-config'

const exec = promisify(execFile)

/** Entry point for features that build on actions (cleanup, browser dev server, workflows). */
export { getAction } from './project-config'

export const OUTPUT_TAIL_MAX = 64 * 1024
const DEFAULT_TASK_TIMEOUT_SEC = 30 * 60
const DEFAULT_SERVER_READY_TIMEOUT_SEC = 120
export const DEFAULT_REMOVING_TIMEOUT_SEC = 120
const PORT_OFFSET_STEP = 10
const KILL_GRACE_MS = 5_000

interface LiveRun {
  run: ActionRun
  kind: ResolvedProjectAction['kind']
  cancel(status: Extract<ActionRunStatus, 'cancelled' | 'timed_out'>): void
  /** Settles when a task exits, or when a server is ready or has given up waiting. */
  settled: Promise<ActionRun>
}

const live = new Map<string, LiveRun>()

// ─── Broadcasting ────────────────────────────────────────────────────────────

function send(channel: string, payload: unknown): void {
  for (const wc of appWebContents()) {
    if (!wc.isDestroyed()) wc.send(channel, payload)
  }
}

function publishRun(run: ActionRun): void {
  send(IPC_CHANNELS.projectActionsRunChanged, { ...run })
}

export function publishNotice(notice: ProjectActionNotice): void {
  send(IPC_CHANNELS.projectActionsNotice, notice)
}

export function appendTail(tail: string, chunk: string): string {
  const next = tail + chunk
  return next.length > OUTPUT_TAIL_MAX ? next.slice(next.length - OUTPUT_TAIL_MAX) : next
}

// ─── Persistence ─────────────────────────────────────────────────────────────

/** A receipt includes HEAD, staged/unstaged changes, and untracked file contents. */
export async function workspaceRevision(cwd: string): Promise<string | null> {
  try {
    const git = async (...args: string[]) => (await exec('git', ['-C', cwd, ...args], { timeout: 5000, maxBuffer: 16 * 1024 * 1024, encoding: 'buffer' })).stdout
    const head = (await git('rev-parse', 'HEAD')).toString().trim()
    const hash = createHash('sha256').update(await git('diff', 'HEAD', '--binary'))
    for (const file of (await git('ls-files', '--others', '--exclude-standard', '-z')).toString().split('\0').filter(Boolean).sort()) {
      const target = path.join(cwd, file)
      const stat = await fs.lstat(target)
      if (stat.size > 16 * 1024 * 1024) return null
      hash.update(file).update('\0').update(stat.isSymbolicLink() ? await fs.readlink(target) : await fs.readFile(target)).update('\0')
    }
    return `${head}:${hash.digest('hex')}`
  } catch { return null }
}

type Receipt = { revision?: string | null; evidence?: BrowserEvidence[] }
function receipt(id: string): Receipt {
  const row = getDb().select().from(appState).where(eq(appState.key, `actionReceipt:${id}`)).get()
  try { return row ? JSON.parse(row.value) : {} } catch { return {} }
}
function saveReceipt(id: string, value: Receipt): void {
  const key = `actionReceipt:${id}`
  const serialized = JSON.stringify(value)
  getDb().insert(appState).values({ key, value: serialized }).onConflictDoUpdate({ target: appState.key, set: { value: serialized } }).run()
}

export function attachBrowserEvidence(runId: string, worktreePath: string, evidence: BrowserEvidence): void {
  const row = getDb().select().from(runsTable).where(eq(runsTable.id, runId)).get()
  if (!row || path.resolve(row.worktreePath) !== path.resolve(worktreePath)) throw new Error(t('projectActions.history.noWorkspaceRun'))
  const saved = receipt(runId)
  if ((saved.evidence?.length ?? 0) >= 10) throw new Error(t('projectActions.history.captureLimit'))
  saved.evidence = [...(saved.evidence ?? []), evidence]
  saveReceipt(runId, saved)
  publishRun({ ...rowToRun(row), ...saved })
}

function rowToRun(row: typeof runsTable.$inferSelect): ActionRun {
  const current = live.get(row.id)
  if (current) return { ...current.run, ...receipt(row.id) }
  return {
    ...receipt(row.id),
    id: row.id,
    projectPath: row.projectPath,
    worktreePath: row.worktreePath,
    actionId: row.actionId,
    trigger: row.trigger as ActionRunTrigger,
    agentLocalId: row.agentLocalId ?? null,
    status: row.status as ActionRunStatus,
    startedAt: row.startedAt,
    endedAt: row.endedAt ?? null,
    exitCode: row.exitCode ?? null,
    url: row.url ?? null,
    outputTail: row.outputTail,
    terminalId: null,
  }
}

function saveRun(run: ActionRun, insert = false): void {
  const values = {
    status: run.status,
    endedAt: run.endedAt,
    exitCode: run.exitCode,
    url: run.url,
    outputTail: run.outputTail,
  }
  if (insert) {
    getDb().insert(runsTable).values({
      id: run.id,
      projectPath: run.projectPath,
      worktreePath: run.worktreePath,
      actionId: run.actionId,
      trigger: run.trigger,
      agentLocalId: run.agentLocalId,
      startedAt: run.startedAt,
      ...values,
    }).run()
  } else {
    getDb().update(runsTable).set(values).where(eq(runsTable.id, run.id)).run()
  }
}

/** Rows a previous app run left open; their processes died with it. */
export function markInterruptedRuns(): number {
  return getDb().update(runsTable)
    .set({ status: 'interrupted', endedAt: Date.now() })
    .where(inArray(runsTable.status, ['running', 'ready']))
    .run().changes
}

export async function listRuns(filter: { projectPath?: string; worktreePath?: string; limit?: number }): Promise<ActionRun[]> {
  const revisions = new Map<string, string | null>()
  const conditions = [
    ...(filter.projectPath ? [eq(runsTable.projectPath, filter.projectPath)] : []),
    ...(filter.worktreePath ? [eq(runsTable.worktreePath, filter.worktreePath)] : []),
  ]
  const runs = getDb().select().from(runsTable)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(runsTable.startedAt))
    .limit(Math.min(Math.max(filter.limit ?? 50, 1), 200))
    .all()
    .map(rowToRun)
  for (const workspace of new Set(runs.map(run => run.worktreePath))) revisions.set(workspace, await workspaceRevision(workspace))
  return runs.map((run) => ({ ...run, historical: !run.revision || run.revision !== revisions.get(run.worktreePath) }))
}

// ─── Port offsets ────────────────────────────────────────────────────────────

/** The main checkout keeps the configured ports; each worktree gets its own block. */
export function portOffsetFor(projectPath: string, worktreePath: string): number {
  if (path.resolve(worktreePath) === path.resolve(projectPath)) return 0
  const db = getDb()
  const existing = db.select().from(portsTable).where(eq(portsTable.worktreePath, worktreePath)).get()
  if (existing) return existing.portOffset
  const used = new Set(db.select({ offset: portsTable.portOffset }).from(portsTable).all().map((r) => r.offset))
  let offset = PORT_OFFSET_STEP
  while (used.has(offset)) offset += PORT_OFFSET_STEP
  db.insert(portsTable).values({ worktreePath, portOffset: offset }).run()
  return offset
}

export function releasePortOffset(worktreePath: string): void {
  getDb().delete(portsTable).where(eq(portsTable.worktreePath, worktreePath)).run()
}

// ─── Process plumbing ────────────────────────────────────────────────────────

export function shellInvocation(command: string, platform: NodeJS.Platform = process.platform): { file: string; args: string[] } {
  if (platform === 'win32') {
    return { file: process.env['ComSpec'] || 'cmd.exe', args: ['/d', '/s', '/c', command] }
  }
  // A login shell picks up the PATH a GUI-launched app lacks (nvm, pnpm, cargo).
  const shell = process.env['SHELL'] || '/bin/sh'
  return { file: shell, args: ['-lc', command] }
}

function killTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return
  if (process.platform === 'win32') {
    void exec('taskkill', ['/pid', String(child.pid), '/T', '/F']).catch(() => {})
    return
  }
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    child.kill('SIGTERM')
  }
  const timer = setTimeout(() => {
    try { process.kill(-child.pid!, 'SIGKILL') } catch { /* already gone */ }
  }, KILL_GRACE_MS)
  timer.unref()
}

function canConnect(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host })
    const done = (ok: boolean) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(1_000, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

// Dev servers differ on whether "localhost" binds IPv4 or IPv6.
async function portOpen(port: number): Promise<boolean> {
  const [v4, v6] = await Promise.all([canConnect(port, '127.0.0.1'), canConnect(port, '::1')])
  return v4 || v6
}

function actionEnv(
  action: ResolvedProjectAction,
  projectPath: string,
  worktreePath: string,
  offset: number,
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value
  Object.assign(env, {
    AGENTKEEPER_PROJECT_PATH: projectPath,
    AGENTKEEPER_WORKTREE_PATH: worktreePath,
    AGENTKEEPER_ACTION: action.id,
    AGENTKEEPER_PORT_OFFSET: String(offset),
    ...(action.port ? { PORT: String(action.port + offset) } : {}),
  })
  return { ...env, ...action.env }
}

// ─── Running ─────────────────────────────────────────────────────────────────

export interface RunActionOptions {
  projectPath: string
  worktreePath: string
  actionId: string
  trigger: ActionRunTrigger
  agentLocalId?: string | null
  /** Overrides the action's timeoutSec, e.g. for worktree.removing. */
  timeoutSec?: number
}

export class ActionNotFoundError extends Error {
  override name = 'ActionNotFoundError'
}

export async function requireTrustedAction(projectPath: string, actionId: string): Promise<{ config: LoadedProjectConfig; action: ResolvedProjectAction }> {
  const config = await loadProjectConfig(projectPath)
  const action = config.actions.find((a) => a.id === actionId)
  if (!action) throw new ActionNotFoundError(t('errors.projectActions.notFound', { id: actionId }))
  if (trustStateOf(config) !== 'trusted') {
    throw new TrustRequiredError(projectPath, config.hash!, t('errors.projectActions.untrusted'))
  }
  return { config, action }
}

/** Addresses of project servers that are accepting connections right now. */
export function liveServerUrls(): string[] {
  return [...live.values()].flatMap((entry) => (entry.run.url ? [entry.run.url] : []))
}

function findLiveServer(worktreePath: string, actionId: string): LiveRun | null {
  for (const entry of live.values()) {
    if (entry.kind === 'server' && entry.run.worktreePath === worktreePath && entry.run.actionId === actionId) return entry
  }
  return null
}

/**
 * Starts the action and returns once it has started. `settled` resolves when
 * a task exits, or when a server is ready (or stopped waiting for its port).
 * Throws TrustRequiredError for an untrusted config; callers decide whether
 * to show the trust dialog or report it.
 */
export async function startAction(options: RunActionOptions): Promise<{ run: ActionRun; settled: Promise<ActionRun> }> {
  const { action } = await requireTrustedAction(options.projectPath, options.actionId)
  const worktreePath = path.resolve(options.worktreePath)

  if (action.kind === 'server') {
    const existing = findLiveServer(worktreePath, action.id)
    if (existing) return { run: { ...existing.run }, settled: existing.settled }
  }

  const offset = portOffsetFor(options.projectPath, worktreePath)
  const env = actionEnv(action, options.projectPath, worktreePath, offset)
  const run: ActionRun = {
    id: randomUUID(),
    projectPath: options.projectPath,
    worktreePath,
    actionId: action.id,
    trigger: options.trigger,
    agentLocalId: options.agentLocalId ?? null,
    status: 'running',
    startedAt: Date.now(),
    endedAt: null,
    exitCode: null,
    url: null,
    outputTail: '',
    terminalId: null,
  }
  run.revision = await workspaceRevision(worktreePath)
  saveRun(run, true)
  saveReceipt(run.id, { revision: run.revision })

  let entry: LiveRun
  try {
    if (action.copy.length) await copyFromMainCheckout(options.projectPath, worktreePath, action.copy)
    const cwd = await resolveActionCwd(worktreePath, action.cwd)
    entry = action.kind === 'server'
      ? startServer(run, action, cwd, env, offset, options.timeoutSec)
      : startTask(run, action, cwd, env, options.timeoutSec)
  } catch (err) {
    run.outputTail = err instanceof Error ? err.message : String(err)
    finish(run, 'failed', null)
    return { run: { ...run }, settled: Promise.resolve({ ...run }) }
  }
  if (run.endedAt === null) live.set(run.id, entry)
  publishRun(run)
  return { run: { ...run }, settled: entry.settled }
}

/** Starts and waits for `settled`. */
export async function runAction(options: RunActionOptions): Promise<ActionRun> {
  return (await startAction(options)).settled
}

function finish(run: ActionRun, status: ActionRunStatus, exitCode: number | null): void {
  if (run.endedAt !== null) return
  run.status = status
  run.exitCode = exitCode
  run.endedAt = Date.now()
  live.delete(run.id)
  saveRun(run)
  publishRun(run)
}

function startTask(
  run: ActionRun,
  action: ResolvedProjectAction,
  cwd: string,
  env: Record<string, string>,
  timeoutOverride?: number,
): LiveRun {
  const { file, args } = shellInvocation(action.command)
  let resolveSettled!: (run: ActionRun) => void
  const settled = new Promise<ActionRun>((resolve) => { resolveSettled = resolve })
  let pendingStatus: Extract<ActionRunStatus, 'cancelled' | 'timed_out'> | null = null

  const child = spawn(file, args, {
    cwd,
    env,
    // Own process group so cancel reaches the whole tree (`pnpm` → `tsc` …).
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const onChunk = (buffer: Buffer) => {
    const chunk = buffer.toString('utf8')
    run.outputTail = appendTail(run.outputTail, chunk)
    send(IPC_CHANNELS.projectActionsOutput, { runId: run.id, chunk })
  }
  child.stdout?.on('data', onChunk)
  child.stderr?.on('data', onChunk)

  const timeoutSec = timeoutOverride ?? action.timeoutSec ?? DEFAULT_TASK_TIMEOUT_SEC
  const timer = setTimeout(() => entry.cancel('timed_out'), timeoutSec * 1000)
  timer.unref()

  const done = (status: ActionRunStatus, code: number | null) => {
    clearTimeout(timer)
    finish(run, status, code)
    resolveSettled({ ...run })
  }
  child.once('error', (err) => {
    run.outputTail = appendTail(run.outputTail, `\n${err.message}\n`)
    done('failed', null)
  })
  child.once('close', (code) => {
    if (pendingStatus) done(pendingStatus, code)
    else done(code === 0 ? 'succeeded' : 'failed', code)
  })

  const entry: LiveRun = {
    run,
    kind: 'task',
    settled,
    cancel(status) {
      if (run.endedAt !== null) return
      pendingStatus = status
      if (status === 'timed_out') {
        run.outputTail = appendTail(run.outputTail, `\n${t('errors.projectActions.timedOut', { seconds: timeoutSec })}\n`)
      }
      killTree(child)
    },
  }
  return entry
}

function startServer(
  run: ActionRun,
  action: ResolvedProjectAction,
  cwd: string,
  env: Record<string, string>,
  offset: number,
  timeoutOverride?: number,
): LiveRun {
  const { file, args } = shellInvocation(action.command)
  let resolveSettled!: (run: ActionRun) => void
  const settled = new Promise<ActionRun>((resolve) => { resolveSettled = resolve })
  let settledOnce = false
  const settle = () => {
    if (settledOnce) return
    settledOnce = true
    resolveSettled({ ...run })
  }
  let pendingStatus: Extract<ActionRunStatus, 'cancelled' | 'timed_out'> | null = null

  const { id, pty } = spawnPty({
    file,
    args,
    cwd,
    env,
    onData: (data) => { run.outputTail = appendTail(run.outputTail, data) },
    onExit: (exitCode) => {
      finish(run, pendingStatus ?? (exitCode === 0 ? 'succeeded' : 'failed'), exitCode)
      settle()
    },
  })
  run.terminalId = id
  writeToPtyTab(id, `\x1b[2m$ ${action.command}\x1b[0m\r\n`)

  const port = action.port ? action.port + offset : null
  if (!port) {
    settle()
  } else {
    const deadline = Date.now() + (timeoutOverride ?? action.timeoutSec ?? DEFAULT_SERVER_READY_TIMEOUT_SEC) * 1000
    const poll = async () => {
      while (run.endedAt === null && Date.now() < deadline) {
        if (await portOpen(port)) {
          if (run.endedAt !== null) return
          run.status = 'ready'
          run.url = `http://localhost:${port}`
          saveRun(run)
          publishRun(run)
          settle()
          return
        }
        await new Promise((r) => setTimeout(r, 500))
      }
      // Still running without an open port: report what we know instead of killing it.
      settle()
    }
    void poll()
  }

  return {
    run,
    kind: 'server',
    settled,
    cancel(status) {
      if (run.endedAt !== null) return
      pendingStatus = status
      try { pty.kill() } catch { killPty(id) }
    },
  }
}

export function cancelRun(runId: string): boolean {
  const entry = live.get(runId)
  if (!entry) return false
  entry.cancel('cancelled')
  return true
}

function isRunInside(worktreePath: string, runPath: string): boolean {
  const relative = path.relative(canonicalPath(worktreePath), canonicalPath(runPath))
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

export async function stopRunsIn(worktreePath: string): Promise<void> {
  const entries = [...live.values()].filter((e) => isRunInside(worktreePath, e.run.worktreePath))
  for (const entry of entries) entry.cancel('cancelled')
  await Promise.all(entries.map((e) => waitForEnd(e.run.id, KILL_GRACE_MS * 2)))
}

export async function stopServersIn(worktreePath: string): Promise<void> {
  const entries = [...live.values()].filter((e) => isRunInside(worktreePath, e.run.worktreePath) && e.kind === 'server')
  for (const entry of entries) entry.cancel('cancelled')
  await Promise.all(entries.map((e) => waitForEnd(e.run.id, KILL_GRACE_MS * 2)))
}

function waitForEnd(runId: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const started = Date.now()
    const check = () => {
      if (!live.has(runId) || Date.now() - started > timeoutMs) resolve()
      else setTimeout(check, 100)
    }
    check()
  })
}

export function liveRunsIn(worktreePath: string): Array<{ id: string; actionId: string; kind: ResolvedProjectAction['kind'] }> {
  return [...live.values()]
    .filter((e) => isRunInside(worktreePath, e.run.worktreePath) && e.run.endedAt === null)
    .map((e) => ({ id: e.run.id, actionId: e.run.actionId, kind: e.kind }))
}

export function stopAllRuns(): void {
  for (const entry of live.values()) entry.cancel('cancelled')
}

// ─── State for the UI ────────────────────────────────────────────────────────

async function isGitIgnored(projectPath: string, file: string): Promise<boolean> {
  try {
    await exec('git', ['-C', projectPath, 'check-ignore', '-q', file])
    return true
  } catch {
    return false
  }
}

export async function getProjectActionsState(projectPath: string): Promise<ProjectActionsState> {
  const config = await loadProjectConfig(projectPath)
  return {
    projectPath,
    platform: config.platform,
    actions: config.actions,
    issues: config.issues,
    hash: config.hash,
    trust: trustStateOf(config),
    files: {
      project: { path: config.project.path, exists: config.project.exists, text: config.project.text },
      local: { path: config.local.path, exists: config.local.exists, text: config.local.text },
    },
    localIgnored: await isGitIgnored(projectPath, config.local.path),
  }
}

export async function saveProjectConfig(projectPath: string, file: 'project' | 'local', text: string): Promise<SaveProjectConfigResult> {
  const result = await writeProjectConfigFile(projectPath, file, text)
  if (!result.ok) return result
  return { ok: true, state: await getProjectActionsState(projectPath) }
}

export async function trustProject(projectPath: string, hash: string): Promise<ProjectActionsState> {
  invalidateProjectConfig(projectPath)
  trustConfig(await loadProjectConfig(projectPath), hash)
  return getProjectActionsState(projectPath)
}

export async function revokeProjectTrust(projectPath: string): Promise<ProjectActionsState> {
  revokeTrust(projectPath)
  return getProjectActionsState(projectPath)
}

// ─── Lifecycle hooks ─────────────────────────────────────────────────────────

function within(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

async function mkdirInside(root: string, dir: string): Promise<boolean> {
  let existing = dir
  while (!(await fs.lstat(existing).then(() => true, () => false))) existing = path.dirname(existing)
  if (!within(root, await fs.realpath(existing))) return false
  await fs.mkdir(dir, { recursive: true })
  return within(root, await fs.realpath(dir))
}

/** Copies matches from the main checkout; never overwrites, never leaves the worktree. */
export async function copyFromMainCheckout(projectPath: string, worktreePath: string, globs: string[]): Promise<string[]> {
  if (!globs.length) return []
  const copied: string[] = []
  const root = await fs.realpath(projectPath)
  const destRoot = await fs.realpath(worktreePath)
  for await (const match of fs.glob(globs, { cwd: root })) {
    const source = path.resolve(root, match)
    const relative = path.relative(root, source)
    if (!within(root, source) || !relative) continue
    if (relative.split(path.sep)[0] === '.git') continue
    // Symlinked directories may point anywhere: the real source must be in
    // the checkout and the real destination folder in the worktree.
    const sourceDir = await fs.realpath(path.dirname(source)).catch(() => null)
    if (!sourceDir || !within(root, sourceDir)) continue
    const stat = await fs.lstat(source).catch(() => null)
    if (!stat || (!stat.isFile() && !stat.isSymbolicLink())) continue
    const dest = path.join(destRoot, relative)
    if (!(await mkdirInside(destRoot, path.dirname(dest)))) continue
    try {
      if (stat.isSymbolicLink()) await fs.symlink(await fs.readlink(source), dest)
      else await fs.copyFile(source, dest, fsConstants.COPYFILE_EXCL)
      copied.push(relative)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  return copied.sort()
}

function hookActions(config: LoadedProjectConfig, event: ActionLifecycleEvent): ResolvedProjectAction[] {
  return config.actions.filter((a) => a.on.includes(event))
}

/**
 * Never throws: the worktree exists either way, and failures surface through
 * notices and run history rather than by undoing the worktree.
 */
export async function runWorktreeCreatedHooks(projectPath: string, worktreePath: string): Promise<LifecycleReport> {
  const event: ActionLifecycleEvent = 'worktree.created'
  const report: LifecycleReport = { event, outcome: 'none', copied: [], runs: [] }
  let config: LoadedProjectConfig
  try {
    config = await loadProjectConfig(projectPath)
  } catch {
    return report
  }
  const actions = hookActions(config, event)
  if (!actions.length) return report
  if (trustStateOf(config) !== 'trusted') {
    publishNotice({ projectPath, worktreePath, kind: 'lifecycle-skipped', event })
    return { ...report, outcome: 'untrusted' }
  }

  report.outcome = 'ok'
  try {
    report.copied = await copyFromMainCheckout(projectPath, worktreePath, [...new Set(actions.flatMap((a) => a.copy))])
  } catch (err) {
    console.warn('[project-actions] copy failed:', err)
    report.outcome = 'failed'
  }
  for (const action of actions) {
    publishNotice({ projectPath, worktreePath, kind: 'lifecycle-running', event, actionId: action.id })
    try {
      const run = await runAction({ projectPath, worktreePath, actionId: action.id, trigger: 'lifecycle' })
      report.runs.push(run)
      if (run.status === 'failed' || run.status === 'timed_out' || run.status === 'cancelled') {
        report.outcome = 'failed'
        publishNotice({ projectPath, worktreePath, kind: 'lifecycle-failed', event, actionId: action.id, run })
      }
    } catch (err) {
      report.outcome = 'failed'
      console.warn(`[project-actions] ${event} ${action.id} failed to start:`, err)
      publishNotice({ projectPath, worktreePath, kind: 'lifecycle-failed', event, actionId: action.id })
    }
  }
  publishNotice({ projectPath, worktreePath, kind: 'lifecycle-done', event, ok: report.outcome === 'ok' })
  return report
}

/** Stops at the first failure so the caller can ask before removing anyway. */
export async function runWorktreeRemovingHooks(projectPath: string, worktreePath: string): Promise<LifecycleReport> {
  const event: ActionLifecycleEvent = 'worktree.removing'
  const report: LifecycleReport = { event, outcome: 'none', copied: [], runs: [] }
  await stopRunsIn(worktreePath)
  let config: LoadedProjectConfig
  try {
    config = await loadProjectConfig(projectPath)
  } catch {
    return report
  }
  const actions = hookActions(config, event)
  if (!actions.length) return report
  if (trustStateOf(config) !== 'trusted') {
    publishNotice({ projectPath, worktreePath, kind: 'lifecycle-skipped', event })
    return { ...report, outcome: 'untrusted' }
  }
  report.outcome = 'ok'
  for (const action of actions) {
    publishNotice({ projectPath, worktreePath, kind: 'lifecycle-running', event, actionId: action.id })
    const run = await runAction({
      projectPath,
      worktreePath,
      actionId: action.id,
      trigger: 'lifecycle',
      timeoutSec: action.timeoutSec ?? DEFAULT_REMOVING_TIMEOUT_SEC,
    }).catch(() => null)
    if (run) report.runs.push(run)
    if (!run || run.status !== 'succeeded') {
      report.outcome = 'failed'
      publishNotice({ projectPath, worktreePath, kind: 'lifecycle-failed', event, actionId: action.id, ...(run ? { run } : {}) })
      return report
    }
  }
  publishNotice({ projectPath, worktreePath, kind: 'lifecycle-done', event, ok: true })
  return report
}

// ─── Feature hooks ───────────────────────────────────────────────────────────

export type FeatureCheckResult =
  | { kind: 'none' }
  | { kind: 'untrusted' }
  | { kind: 'denied'; message: string }
  | { kind: 'ran'; action: ResolvedProjectAction; run: ActionRun }

/**
 * Runs the project's `check` action for a feature such as push review.
 * `authorize` gates runs an agent caused; it gets the effective cwd.
 */
export async function runCheckFor(
  projectPath: string,
  worktreePath: string,
  agentLocalId: string | null,
  authorize?: (action: ResolvedProjectAction, cwd: string) => Promise<string | null>,
): Promise<FeatureCheckResult> {
  const config = await loadProjectConfig(projectPath)
  const action = config.actions.find((a) => a.id === 'check')
  if (!action) return { kind: 'none' }
  if (trustStateOf(config) !== 'trusted') {
    publishNotice({ projectPath, worktreePath, kind: 'trust-required', actionId: action.id })
    return { kind: 'untrusted' }
  }
  if (authorize) {
    const denied = await authorize(action, await resolveActionCwd(worktreePath, action.cwd))
    if (denied) return { kind: 'denied', message: denied }
  }
  const run = await runAction({ projectPath, worktreePath, actionId: action.id, trigger: 'feature', agentLocalId })
  return { kind: 'ran', action, run }
}
