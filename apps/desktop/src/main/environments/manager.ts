import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { z } from 'zod'
import { t } from '../translate'
import {
  createOutputSchema,
  listOutputSchema,
  resumeOutputSchema,
  statusOutputSchema,
  type CreateEnvironmentInput,
  type EnvironmentCommand,
  type EnvironmentConnectionTarget,
  type EnvironmentCreateOutput,
  type EnvironmentDestroyPreview,
  type EnvironmentDestroyResult,
  type EnvironmentInfo,
  type EnvironmentOperation,
  type EnvironmentProviderState,
  type EnvironmentSsh,
  type ResolvedEnvironmentRecipe,
} from '../../shared/environments'
import { readResult, runRecipeCommand, stopLeftover, type RecipeCommandResult } from './run-command'
import type { EnvironmentRemote, RemoteActivity } from './remote'
import { ensureLoginKey, environmentDir, pinHostKey } from './ssh'
import type { EnvironmentRecord, EnvironmentStore } from './store'

export interface TrustedRecipes {
  /** The project's current recipe and whether its config is trusted; null when it no longer has one. */
  current(projectPath: string, recipeId: string): Promise<{ recipe: ResolvedEnvironmentRecipe; hash: string; trusted: boolean } | null>
  /** Whether the user still trusts a config hash reviewed earlier. */
  isTrusted(projectPath: string, hash: string): boolean
  untrusted(projectPath: string, hash: string): Error
}

export interface EnvironmentManagerOptions {
  /** AgentKeeper's folder for environments: state, pinned keys, results. */
  root: string
  /** From `ownerId`, so `list` never reports another AgentKeeper's resources. */
  owner: string
  store: EnvironmentStore
  recipes: TrustedRecipes
  remote: EnvironmentRemote
  onChange: (environments: EnvironmentInfo[]) => void
  /** How long to wait for a provider to reach the state a command asked for. */
  settleTimeoutMs?: number
  settleIntervalMs?: number
  now?: () => number
  /** Length of an idle minute, and how often idle environments are looked for; e2e tests shorten it. */
  minuteMs?: number
}

interface ActiveOperation {
  kind: EnvironmentOperation
  controller: AbortController
  promise: Promise<unknown>
}

class CancelledError extends Error {
  override name = 'CancelledError'
}
/** The runtime is stopping: leave the record as it is, so the next start recovers it. */
class StoppingError extends Error {
  override name = 'StoppingError'
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

function parseOutput<T extends z.ZodType>(schema: T, text: string | null, command: EnvironmentCommand): z.output<T> {
  if (text === null) throw new Error(t('environments.errors.noOutput', { command }))
  let raw: unknown
  try { raw = JSON.parse(text) } catch { throw new Error(t('environments.errors.invalidOutput', { command, detail: 'not JSON' })) } // i18n-ignore: parser detail
  const parsed = schema.safeParse(raw)
  if (parsed.success) return parsed.data
  const detail = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'output'}: ${issue.message}`).join('; ')
  throw new Error(t('environments.errors.invalidOutput', { command, detail }))
}

export class EnvironmentManager {
  private readonly active = new Map<string, ActiveOperation>()
  /** Since when no runtime was running in an environment. */
  private readonly stopped = new Map<string, number>()
  /** When someone last opened a connection to an environment. */
  private readonly opened = new Map<string, number>()
  private stopping = false
  private idleTimer: ReturnType<typeof setInterval> | null = null
  private idleTick: Promise<void> | null = null

  constructor(private readonly options: EnvironmentManagerOptions) {}

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  // ─── Reading ───────────────────────────────────────────────────────────────

  list(): EnvironmentInfo[] {
    return this.options.store.list().map((record) => this.info(record))
  }

  private info(record: EnvironmentRecord): EnvironmentInfo {
    return {
      id: record.id,
      name: record.name,
      projectPath: record.projectPath,
      recipeId: record.recipeId,
      state: record.state,
      operation: record.operation?.kind ?? null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      destination: record.ssh
        ? { host: record.ssh.host, user: record.ssh.user, port: record.ssh.port, hostKey: record.ssh.hostKey, profile: record.ssh.profile ?? null }
        : null,
      runtimeVersion: record.runtimeVersion,
      lastCheck: record.lastCheck,
      error: record.error,
      outputTail: record.outputTail,
      canSuspend: Boolean(record.recipe.commands.suspend && record.recipe.commands.resume),
      idleSuspendMinutes: record.recipe.idleSuspendMinutes,
      orphan: record.orphan,
    }
  }

  private require(id: string): EnvironmentRecord {
    const record = this.options.store.get(id)
    if (!record) throw new Error(t('environments.errors.notFound', { id }))
    return record
  }

  private update(id: string, patch: Partial<EnvironmentRecord>): EnvironmentRecord {
    const record = this.options.store.update(id, patch, this.now())
    this.options.onChange(this.list())
    return record
  }

  // ─── Running recipe commands ───────────────────────────────────────────────

  /**
   * The project's current recipe if it still has one, so a broken destroy
   * command can be fixed; otherwise the commands the environment was made
   * with. Either way they must be trusted right now.
   */
  private async trustedRecipe(record: EnvironmentRecord): Promise<ResolvedEnvironmentRecipe> {
    const { recipes } = this.options
    const current = await recipes.current(record.projectPath, record.recipeId)
    if (current) {
      if (!current.trusted) throw recipes.untrusted(record.projectPath, current.hash)
      if (current.hash !== record.recipeHash) this.update(record.id, { recipe: current.recipe, recipeHash: current.hash })
      return current.recipe
    }
    if (!recipes.isTrusted(record.projectPath, record.recipeHash)) throw recipes.untrusted(record.projectPath, record.recipeHash)
    return record.recipe
  }

  private resultFile(id: string, command: EnvironmentCommand): string {
    return path.join(environmentDir(this.options.root, id), `${command}.json`)
  }

  private commandEnv(recipe: ResolvedEnvironmentRecipe, projectPath: string): Record<string, string> {
    return {
      ...recipe.env,
      AGENTKEEPER_ENV_OWNER: this.options.owner,
      AGENTKEEPER_ENV_RECIPE: recipe.id,
      AGENTKEEPER_PROJECT_PATH: projectPath,
    }
  }

  private workingFolder(projectPath: string): string {
    return fs.existsSync(projectPath) ? projectPath : this.options.root
  }

  private async exec(id: string, name: EnvironmentCommand, signal: AbortSignal, extra: Record<string, string> = {}): Promise<RecipeCommandResult> {
    const record = this.require(id)
    const recipe = await this.trustedRecipe(record)
    const command = recipe.commands[name]
    if (!command) throw new Error(t('environments.errors.noCommand', { recipe: recipe.id, command: name }))
    const scratch = path.join(environmentDir(this.options.root, id), 'state')
    fs.mkdirSync(scratch, { recursive: true, mode: 0o700 })
    const result = await runRecipeCommand({
      command: command.command,
      timeoutSec: command.timeoutSec,
      cwd: this.workingFolder(record.projectPath),
      env: {
        ...this.commandEnv(recipe, record.projectPath),
        AGENTKEEPER_ENV_ID: id,
        AGENTKEEPER_ENV_NAME: record.name,
        AGENTKEEPER_ENV_RESOURCE: record.resource ?? '',
        AGENTKEEPER_ENV_STATE_DIR: scratch,
        ...extra,
      },
      outputFile: this.resultFile(id, name),
      signal,
      onSpawn: (process) => {
        const operation = this.options.store.get(id)?.operation
        if (operation) this.options.store.update(id, { operation: { ...operation, process } }, this.now())
      },
    })
    if (this.stopping) throw new StoppingError()
    const operation = this.options.store.get(id)?.operation
    this.options.store.update(id, { ...(result.tail ? { outputTail: result.tail } : {}), ...(operation ? { operation: { ...operation, process: null } } : {}) }, this.now())
    if (result.outcome === 'cancelled') throw new CancelledError(t('environments.errors.cancelled'))
    return result
  }

  private async execOk(id: string, name: EnvironmentCommand, signal: AbortSignal, extra?: Record<string, string>): Promise<RecipeCommandResult> {
    const result = await this.exec(id, name, signal, extra)
    this.assertOk(result, name, this.require(id).recipe)
    return result
  }

  private assertOk(result: RecipeCommandResult, command: EnvironmentCommand, recipe: ResolvedEnvironmentRecipe): void {
    if (result.outcome === 'timed-out') throw new Error(t('environments.errors.timedOut', { command, seconds: recipe.commands[command]?.timeoutSec ?? 0 }))
    if (result.code !== 0) throw new Error(t('environments.errors.commandFailed', { command, code: result.code ?? '?' }))
  }

  /** One operation per environment; a second destroy joins the first. */
  private operate(id: string, kind: EnvironmentOperation, work: (signal: AbortSignal) => Promise<void>): Promise<EnvironmentInfo> {
    if (this.stopping) return Promise.reject(new StoppingError(t('environments.errors.stopping')))
    const running = this.active.get(id)
    if (running) {
      if (kind === 'destroy' && running.kind === 'destroy') return running.promise.then(() => this.info(this.require(id)))
      return Promise.reject(new Error(t('environments.errors.busy')))
    }
    this.require(id)
    const controller = new AbortController()
    this.stopped.delete(id)
    this.update(id, { operation: { kind, startedAt: this.now(), process: null } })
    const promise = (async () => {
      try {
        await work(controller.signal)
      } catch (error) {
        if (this.stopping) return
        throw controller.signal.aborted ? new CancelledError(t('environments.errors.cancelled')) : error
      } finally {
        this.active.delete(id)
        if (!this.stopping) this.update(id, { operation: null })
      }
    })()
    this.active.set(id, { kind, controller, promise })
    return promise.then(() => this.info(this.require(id)))
  }

  // ─── Provider state ────────────────────────────────────────────────────────

  /** Addresses may change across a restart; the machine's identity may not. */
  private acceptAddress(id: string, ssh: EnvironmentSsh | undefined): void {
    if (!ssh) return
    const known = this.require(id).ssh
    if (known && known.hostKey !== ssh.hostKey) throw new Error(t('environments.errors.hostKeyChanged'))
    if (!known) pinHostKey(this.options.root, id, ssh.hostKey)
    this.options.store.update(id, { ssh }, this.now())
  }

  private async providerState(id: string, signal: AbortSignal): Promise<EnvironmentProviderState> {
    const result = await this.execOk(id, 'status', signal)
    const status = parseOutput(statusOutputSchema, result.output, 'status')
    this.acceptAddress(id, status.ssh)
    this.options.store.update(id, { lastCheck: { state: status.state, at: this.now() } }, this.now())
    return status.state
  }

  /** A command is about to change the state, so only an answer given after it says whether the machine is still up. */
  private forgetProviderState(id: string): void {
    this.options.store.update(id, { lastCheck: null }, this.now())
  }

  private async waitFor(id: string, wanted: EnvironmentProviderState, signal: AbortSignal): Promise<EnvironmentProviderState> {
    const deadline = Date.now() + (this.options.settleTimeoutMs ?? 60_000)
    for (;;) {
      const state = await this.providerState(id, signal)
      if (state === wanted || Date.now() >= deadline) return state
      await new Promise((resolve) => setTimeout(resolve, this.options.settleIntervalMs ?? 2_000))
      if (signal.aborted) throw new CancelledError(t('environments.errors.cancelled'))
    }
  }

  /** The only place a record becomes `destroyed`; callers just read the provider's state. */
  private markDestroyed(id: string, error: string | null): void {
    const record = this.require(id)
    if (record.lastCheck?.state !== 'destroyed') throw new Error('markDestroyed without a status check') // i18n-ignore: programming error
    this.update(id, { state: 'destroyed', remoteCommand: null, runtimeVersion: null, error })
  }

  private async provision(id: string, signal: AbortSignal): Promise<void> {
    const { ssh } = this.require(id)
    if (!ssh) throw new Error(t('environments.errors.incomplete'))
    await this.options.remote.waitForSsh(id, ssh, signal)
    const runtime = await this.options.remote.ensureRuntime(id, ssh, signal)
    if (this.stopping) throw new StoppingError()
    this.update(id, { remoteCommand: runtime.remoteCommand, runtimeVersion: runtime.version })
  }

  private async applyProviderState(id: string, state: EnvironmentProviderState, signal: AbortSignal): Promise<void> {
    if (state === 'destroyed') return this.markDestroyed(id, null)
    if (state === 'suspended') { this.update(id, { state: 'suspended', error: null }); return }
    if (state === 'pending') { this.update(id, { state: 'failed', error: t('environments.errors.pending') }); return }
    await this.provision(id, signal)
    this.update(id, { state: 'ready', error: null })
  }

  /** Records a failure, then asks the provider what is left. Never destroys anything on its own. */
  private async settleFailure(id: string, error: unknown): Promise<void> {
    if (this.stopping) return
    this.update(id, { state: 'failed', error: message(error) })
    try {
      const state = await this.providerState(id, new AbortController().signal)
      if (state === 'destroyed') this.markDestroyed(id, message(error))
      else if (state === 'suspended') this.update(id, { state: 'suspended' })
      else if (state === 'running' && this.require(id).remoteCommand) this.update(id, { state: 'ready' })
    } catch { /* unknown stays `failed`, which tells the user something may be left */ }
  }

  // ─── Operations ────────────────────────────────────────────────────────────

  /** `clientKeys`: public keys of clients that will connect, besides this runtime's own. */
  async create(input: CreateEnvironmentInput, clientKeys: string[] = []): Promise<EnvironmentInfo> {
    const current = await this.options.recipes.current(input.projectPath, input.recipeId)
    if (!current) throw new Error(t('environments.errors.noRecipe', { recipe: input.recipeId }))
    if (!current.trusted) throw this.options.recipes.untrusted(input.projectPath, current.hash)
    const id = `ak-${randomBytes(6).toString('hex')}`
    const name = (input.name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) || `${input.recipeId}-${id.slice(3, 7)}`
    const keys = new Set([ensureLoginKey(this.options.root)])
    for (const key of clientKeys) {
      if (!/^ssh-ed25519 [A-Za-z0-9+/=]+( [A-Za-z0-9@._-]+)?$/.test(key)) throw new Error('Invalid client key') // i18n-ignore: programming error
      keys.add(key)
    }
    const dir = environmentDir(this.options.root, id)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const authorizedKeys = path.join(dir, 'authorized_keys')
    fs.writeFileSync(authorizedKeys, `${[...keys].join('\n')}\n`, { mode: 0o600 })
    this.insert({ id, name, projectPath: input.projectPath, recipe: current.recipe, hash: current.hash, state: 'creating', orphan: false })
    void this.operate(id, 'create', async (signal) => {
      try {
        const result = await this.execOk(id, 'create', signal, { AGENTKEEPER_ENV_AUTHORIZED_KEYS_FILE: authorizedKeys })
        this.acceptCreated(id, parseOutput(createOutputSchema, result.output, 'create'))
        await this.provision(id, signal)
        this.update(id, { state: 'ready', error: null })
      } catch (error) {
        await this.settleFailure(id, signal.aborted ? new CancelledError(t('environments.errors.cancelled')) : error)
      }
    }).catch((error: unknown) => { if (!this.stopping) console.error(`[environments] create ${id}:`, error) })
    return this.info(this.require(id))
  }

  private insert(input: { id: string; name: string; projectPath: string; recipe: ResolvedEnvironmentRecipe; hash: string; state: EnvironmentRecord['state']; orphan: boolean }): void {
    const now = this.now()
    this.options.store.insert({
      id: input.id,
      name: input.name,
      projectPath: input.projectPath,
      recipeId: input.recipe.id,
      recipe: input.recipe,
      recipeHash: input.hash,
      state: input.state,
      operation: null,
      createdAt: now,
      updatedAt: now,
      ssh: null,
      resource: null,
      workspaces: [],
      remoteCommand: null,
      runtimeVersion: null,
      lastCheck: null,
      error: null,
      outputTail: '',
      orphan: input.orphan,
    })
  }

  private acceptCreated(id: string, output: EnvironmentCreateOutput): void {
    this.acceptAddress(id, output.ssh)
    this.update(id, { resource: output.resource ?? null, workspaces: output.workspaces ?? [] })
  }

  check(id: string): Promise<EnvironmentInfo> {
    return this.operate(id, 'check', async (signal) => {
      try {
        await this.applyProviderState(id, await this.providerState(id, signal), signal)
      } catch (error) {
        if (!this.stopping) this.options.store.update(id, { error: message(error) }, this.now())
        throw error
      }
    })
  }

  async suspend(id: string): Promise<EnvironmentInfo> {
    const record = this.require(id)
    if (record.state !== 'ready') throw new Error(t('environments.errors.notReady'))
    // Clients disconnect once the operation starts, so refuse before that.
    await this.trustedRecipe(record)
    return this.operate(id, 'suspend', (signal) => this.changePower(id, 'suspend', signal))
  }

  resume(id: string): Promise<EnvironmentInfo> {
    if (this.require(id).state !== 'suspended') return Promise.reject(new Error(t('environments.errors.notSuspended')))
    return this.operate(id, 'resume', (signal) => this.changePower(id, 'resume', signal))
  }

  private async changePower(id: string, command: 'suspend' | 'resume', signal: AbortSignal): Promise<void> {
    const wanted = command === 'suspend' ? 'suspended' : 'running'
    let started = false
    try {
      await this.trustedRecipe(this.require(id))
      started = true
      this.forgetProviderState(id)
      const result = await this.execOk(id, command, signal)
      if (command === 'resume' && result.output !== null) this.acceptAddress(id, parseOutput(resumeOutputSchema, result.output, 'resume').ssh)
      const state = await this.waitFor(id, wanted, signal)
      if (state !== wanted) throw new Error(t('environments.errors.unexpectedState', { command, state }))
      await this.applyProviderState(id, state, signal)
    } catch (error) {
      if (started) await this.settleFailure(id, error)
      throw error
    }
  }

  cancel(id: string): boolean {
    const running = this.active.get(id)
    // A half-cancelled destroy is worse than a finished one, and the user already confirmed it.
    if (!running || running.kind === 'destroy') return false
    running.controller.abort()
    return true
  }

  // ─── Destroy ───────────────────────────────────────────────────────────────

  async previewDestroy(id: string): Promise<EnvironmentDestroyPreview> {
    const record = this.require(id)
    let notInspected: EnvironmentDestroyPreview['notInspected'] = null
    let repositories: EnvironmentDestroyPreview['repositories'] = []
    let incomplete = false
    let activeSessions: number | null = null
    if (record.state === 'destroyed') {
      // Nothing left to lose.
    } else if (record.state === 'suspended') notInspected = 'suspended'
    else if (!record.ssh) notInspected = 'no-connection'
    else {
      try {
        ({ repositories, incomplete } = await this.options.remote.inspectWork(id, record.ssh, record.workspaces))
        if (record.remoteCommand) {
          activeSessions = await this.options.remote.activity(id, record.ssh, record.remoteCommand).then((a: RemoteActivity) => a.activeSessions, () => null)
        }
      } catch {
        notInspected = 'unreachable'
      }
    }
    const confirmation = createHash('sha256')
      .update(JSON.stringify([id, record.ssh, notInspected, repositories, incomplete, (activeSessions ?? 0) > 0]))
      .digest('hex')
    return { id, name: record.name, notInspected, repositories, incomplete, activeSessions, confirmation }
  }

  async destroy(id: string, confirmation: string): Promise<EnvironmentDestroyResult> {
    if (this.active.get(id)?.kind !== 'destroy') {
      const preview = await this.previewDestroy(id)
      if (preview.confirmation !== confirmation) return { status: 'changed', preview }
      await this.trustedRecipe(this.require(id))
    }
    const environment = await this.operate(id, 'destroy', async (signal) => {
      await this.trustedRecipe(this.require(id))
      this.forgetProviderState(id)
      let failure: unknown = null
      try {
        // Already verified as gone: only check again.
        if (this.require(id).state !== 'destroyed') await this.execOk(id, 'destroy', signal)
      } catch (error) {
        if (this.stopping) throw error
        failure = error
      }
      try {
        const state = failure ? await this.providerState(id, signal) : await this.waitFor(id, 'destroyed', signal)
        if (state === 'destroyed') return this.markDestroyed(id, null)
        failure ??= new Error(t('environments.errors.unexpectedState', { command: 'destroy', state }))
      } catch (error) {
        if (this.stopping) throw error
        failure ??= new Error(t('environments.errors.destroyUnverified', { detail: message(error) }))
      }
      this.update(id, { state: 'failed', error: message(failure) })
    })
    return { status: 'done', environment }
  }

  forget(id: string): void {
    if (this.require(id).state !== 'destroyed' || this.active.has(id)) throw new Error(t('environments.errors.notDestroyed'))
    this.options.store.remove(id)
    fs.rmSync(environmentDir(this.options.root, id), { recursive: true, force: true })
    this.options.onChange(this.list())
  }

  // ─── Connect ───────────────────────────────────────────────────────────────

  /** Checks the environment is usable and returns what a client needs to open an SSH connection. */
  async connectionTarget(id: string): Promise<EnvironmentConnectionTarget> {
    const record = this.require(id)
    if (record.operation) throw new Error(t('environments.errors.busy'))
    if (record.state !== 'ready' || !record.ssh || !record.remoteCommand) throw new Error(t('environments.errors.notReady'))
    this.opened.set(id, this.now())
    return { id, name: record.name, ssh: record.ssh, remoteCommand: record.remoteCommand }
  }

  // ─── Orphans ───────────────────────────────────────────────────────────────

  async findOrphans(projectPath: string, recipeId: string): Promise<EnvironmentInfo[]> {
    const current = await this.options.recipes.current(projectPath, recipeId)
    if (!current) throw new Error(t('environments.errors.noRecipe', { recipe: recipeId }))
    if (!current.trusted) throw this.options.recipes.untrusted(projectPath, current.hash)
    const command = current.recipe.commands.list
    if (!command) throw new Error(t('environments.errors.noCommand', { recipe: recipeId, command: 'list' }))
    fs.mkdirSync(this.options.root, { recursive: true, mode: 0o700 })
    const folder = fs.mkdtempSync(path.join(this.options.root, '.list-'))
    try {
      const result = await runRecipeCommand({
        command: command.command,
        timeoutSec: command.timeoutSec,
        cwd: this.workingFolder(projectPath),
        env: this.commandEnv(current.recipe, projectPath),
        outputFile: path.join(folder, 'list.json'),
        signal: new AbortController().signal,
      })
      this.assertOk(result, 'list', current.recipe)
      const { environments } = parseOutput(listOutputSchema, result.output, 'list')
      const known = new Set(this.options.store.list().map((record) => record.id))
      const found = environments.filter((entry) => entry.state !== 'destroyed' && !known.has(entry.id))
      for (const entry of found) {
        this.insert({ id: entry.id, name: entry.id, projectPath, recipe: current.recipe, hash: current.hash, state: 'failed', orphan: true })
      }
      if (found.length) this.options.onChange(this.list())
      return found.map((entry) => this.info(this.require(entry.id)))
    } finally {
      fs.rmSync(folder, { recursive: true, force: true })
    }
  }

  // ─── Restart recovery ──────────────────────────────────────────────────────

  /** Settles what a runtime that died mid-operation left behind. */
  async recover(): Promise<void> {
    const interrupted = this.options.store.list().filter((record) => record.operation && !this.active.has(record.id))
    await Promise.all(interrupted.map(async (record) => {
      const { id } = record
      const { kind, process: leftover } = record.operation!
      if (leftover) await stopLeftover(leftover)
      const note = t('environments.errors.interrupted', { operation: kind })
      if (kind === 'create' && !record.ssh) {
        // The command may have finished after the runtime died; its result file has the destination.
        const output = readResult(this.resultFile(id, 'create'))
        if (output !== null) {
          try { this.acceptCreated(id, parseOutput(createOutputSchema, output, 'create')) } catch { /* handled by the status check */ }
        }
      }
      const state = record.state === 'destroyed' || (kind === 'check' && record.state !== 'creating') ? record.state : 'failed'
      this.update(id, { operation: null, state, error: note })
      await this.check(id).catch((error: unknown) => {
        if (!this.stopping) this.update(id, { error: `${note} ${message(error)}` })
      })
    }))
  }

  get activeOperations(): number {
    return this.active.size
  }

  /** Stops running commands but keeps their records marked, so the next start checks them. */
  async stop(): Promise<void> {
    this.stopping = true
    if (this.idleTimer) clearInterval(this.idleTimer)
    const running = [...this.active.values()]
    for (const operation of running) operation.controller.abort()
    await Promise.race([
      Promise.allSettled(running.map((operation) => operation.promise)),
      new Promise((resolve) => setTimeout(resolve, 6_000)),
    ])
  }

  // ─── Idle suspend ──────────────────────────────────────────────────────────

  startIdleMonitor(): void {
    this.idleTimer ??= setInterval(() => {
      this.idleTick ??= this.checkIdle()
        .catch((error: unknown) => console.warn('[environments] idle check failed:', error))
        .finally(() => { this.idleTick = null })
    }, this.options.minuteMs ?? 60_000)
    this.idleTimer.unref()
  }

  /**
   * Idle is what the runtime inside says it is: no session working or waiting
   * for an answer, and no use for the whole time. A connected client alone
   * is not use. Anything we cannot read counts as busy.
   */
  async checkIdle(): Promise<void> {
    for (const record of this.options.store.list()) {
      const { id } = record
      if (record.state !== 'ready' || record.operation || !record.ssh || !record.remoteCommand) continue
      let recipe: ResolvedEnvironmentRecipe
      try { recipe = await this.trustedRecipe(record) } catch { continue }
      const minutes = recipe.idleSuspendMinutes
      if (minutes === null || !recipe.commands.suspend) continue
      let activity: RemoteActivity
      try {
        activity = await this.options.remote.activity(id, record.ssh, record.remoteCommand)
      } catch {
        this.stopped.delete(id)
        continue
      }
      const now = this.now()
      let since: number
      if (activity.running) {
        this.stopped.delete(id)
        if (activity.activeSessions || activity.idleForMs === null) continue
        since = now - activity.idleForMs
      } else {
        since = this.stopped.get(id) ?? now
        this.stopped.set(id, since)
      }
      // A machine can come back from suspend with its old idle time, and
      // someone who just connected has not done anything there yet.
      since = Math.max(since, this.options.store.get(id)?.lastCheck?.at ?? 0, this.opened.get(id) ?? 0)
      if (now - since < minutes * (this.options.minuteMs ?? 60_000)) continue
      await this.suspend(id).catch((error: unknown) => console.warn(`[environments] idle suspend of ${id} failed:`, error))
    }
  }
}
