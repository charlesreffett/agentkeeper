import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import type { HarnessAdapter, HarnessAuth, HarnessAuthDetail, HarnessMaintenanceDescriptor, HarnessLimitSnapshot, HarnessUsageReader, HarnessAvailability, HarnessCapabilities, HarnessCLIOptions, HarnessEvent, HarnessModelInfo, HarnessPermissionMode, HarnessSessionOptions, HarnessApprovalChannel } from '@agentkeeper/core'
import { sanitizeCustomModel } from '@agentkeeper/core'
import { resolveBin, type BinConfig } from './bin'
import { spawnHarnessProcess } from './cli-process'
import { nextPromptForTurn } from './codex'
import { readAcpUpdatesFile } from './acp-transcript'
import { acpApprovalRequest } from './protocol-approvals'
import { grokAuthDetail, grokUsageReader } from './grok-usage'
import { t } from '../translate'
import { prepareAcpMcp } from './acp-mcp'
import { harnessExitText } from './limit-labels'

const execFileAsync = promisify(execFile)

type RpcMessage = { jsonrpc?: string; id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } }

type AcpPermissionOutcome = { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' }
type AcpPermissionHandler = (params: Record<string, unknown> | undefined) => Promise<AcpPermissionOutcome>

// Sessions without an approval channel (one-shot prompts) keep the old
// behavior: the agent's first offered option, which ACP agents list allow-first.
function firstOptionOutcome(params: Record<string, unknown> | undefined): AcpPermissionOutcome {
  const options = (params?.options as Array<{ optionId?: string }> | undefined) ?? []
  const optionId = options[0]?.optionId
  return optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' }
}

export function acpPermissionHandler(channel: HarnessApprovalChannel, cwd: string, signal?: AbortSignal): AcpPermissionHandler {
  return async (params) => {
    const request = acpApprovalRequest(params, cwd)
    if (!request) return firstOptionOutcome(params)
    const decision = await channel.request(request, signal)
    return request.options.some(option => option.id === decision.optionId)
      ? { outcome: 'selected', optionId: decision.optionId }
      : { outcome: 'cancelled' }
  }
}

class AcpConnection {
  private nextId = 1
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  readonly updates: RpcMessage[] = []
  private waiters: Array<() => void> = []
  private exitError: Error | null = null

  constructor(readonly child: ChildProcessWithoutNullStreams, onPermission?: AcpPermissionHandler) {
    const lines = readline.createInterface({ input: child.stdout })
    lines.on('line', (line) => {
      let message: RpcMessage
      try { message = JSON.parse(line) as RpcMessage } catch { return }
      if (message.id !== undefined && !message.method) {
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.pending.delete(message.id)
        if (message.error) pending.reject(new Error(message.error.message ?? t('harness.errors.acpRequestFailed')))
        else pending.resolve(message.result)
        return
      }
      if (message.id !== undefined && message.method === 'session/request_permission') {
        const id = message.id
        const answer = onPermission
          ? onPermission(message.params)
          : Promise.resolve(firstOptionOutcome(message.params))
        answer
          .catch(() => ({ outcome: 'cancelled' }) as AcpPermissionOutcome)
          .then((outcome) => this.write({ jsonrpc: '2.0', id, result: { outcome } }))
        return
      }
      this.updates.push(message)
      this.waiters.splice(0).forEach((wake) => wake())
    })
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4_000) })
    // Without this a crashed agent leaves every in-flight request pending and
    // the turn loop waiting on updates that never arrive.
    const fail = (reason: string) => {
      const detail = stderr.trim()
      const error = new Error(detail ? `${reason}: ${detail}` : reason)
      this.exitError ??= error
      const pending = [...this.pending.values()]
      this.pending.clear()
      for (const entry of pending) entry.reject(error)
    }
    // EPIPE from writing to a dead agent must not become an uncaught exception;
    // the exit handler already reports the failure.
    child.stdin.on('error', () => {})
    child.once('exit', (code, signal) => fail(harnessExitText(code, signal)))
    child.once('error', (error) => fail(error.message))
  }

  private write(message: RpcMessage) { this.child.stdin.write(`${JSON.stringify(message)}\n`) }
  request(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (this.exitError) return Promise.reject(this.exitError)
    const id = this.nextId++
    const promise = new Promise<unknown>((resolve, reject) => this.pending.set(id, { resolve, reject }))
    this.write({ jsonrpc: '2.0', id, method, params })
    return promise
  }
  async takeUpdate(): Promise<RpcMessage> {
    while (!this.updates.length) await new Promise<void>((resolve) => this.waiters.push(resolve))
    return this.updates.shift()!
  }
  pushUpdate(message: RpcMessage) {
    this.updates.push(message)
    this.waiters.splice(0).forEach((wake) => wake())
  }
  notify(method: string, params: Record<string, unknown>) { this.write({ jsonrpc: '2.0', method, params }) }
}

const ACP_LOAD_TIMEOUT_MS = 30_000

type AcpHarnessConfig = {
  id: 'cursor' | 'grok' | 'copilot'
  name: string
  bin: BinConfig
  args: string[]
  authMethod?: string
  defaultModel: string
  provider: string
  login: { command: string; args: string[] }
  // Where the agent persists its ACP update stream, when it does — read
  // directly so history loads without spawning (or authenticating) the agent.
  updatesFile?: (sessionId: string, cwd: string) => string
  usage?: HarnessUsageReader
  readLimits?: (runCLI: (args: string[]) => Promise<string>) => Promise<HarnessLimitSnapshot>
  probeAuth?: (runCLI: (args: string[]) => Promise<string>) => Promise<HarnessAuthDetail>
  selfUpdate?: { args: string[]; owns(realPath: string): boolean }
  npmPackage?: string
  capabilities?: Partial<HarnessCapabilities>
  latestSelfVersion?: (runCLI: (args: string[]) => Promise<string>) => Promise<string | null>
}

// Strips terminal colour codes so status text can be matched.
const ANSI = /\u001b\[[0-9;]*m/g

/** Not wired: the Cursor CLI has no usage command yet; `about --format json`
 *  only gives `subscriptionTier`. Once it reports usage, map it here and set
 *  `readLimits: readCursorLimits` on cursorHarness so the card appears. */
export async function readCursorLimits(_runCLI: (args: string[]) => Promise<string>): Promise<HarnessLimitSnapshot> {
  throw new Error(t('errors.acp.cursorCliDoesNotReportPlan'))
}

/** `cursor-agent status` prints "✓ Logged in as <email>" when signed in. */
export function cursorAuthFromStatus(output: string): HarnessAuthDetail {
  const text = output.replace(ANSI, '').trim()
  const match = /Logged in as\s+(\S+)/i.exec(text)
  if (match && !/not logged in/i.test(text)) return { type: 'cli', status: 'authenticated', detail: t('harness.auth.signedInAs', { account: match[1] }) }
  return { type: 'cli', status: 'unauthenticated', detail: t('harness.auth.notSignedInCursor') }
}

export function modelsFromAcp(value: unknown, fallback: HarnessModelInfo): HarnessModelInfo[] {
  if (!value || typeof value !== 'object') return [fallback]
  const root = value as Record<string, unknown>
  const nested = root.models
  const state = nested && !Array.isArray(nested) && typeof nested === 'object'
    ? nested as Record<string, unknown>
    : root
  const list = (Array.isArray(root.models) ? root.models : state.availableModels ?? state.models) as Array<Record<string, unknown>> | undefined
  if (!Array.isArray(list) || !list.length) return [fallback]
  const current = String(state.currentModelId ?? state.currentValue ?? '')
  const seen = new Set<string>()
  return list.map((model) => {
    const value = String(model.modelId ?? model.value ?? '')
    const effort = acpModelEfforts(model)
    return {
      value, label: String(model.name ?? model.label ?? value), description: typeof model.description === 'string' ? model.description : undefined, provider: fallback.provider, isDefault: value === current,
      supportsEffort: effort.levels.length > 0,
      ...(effort.levels.length ? { effortLevels: effort.levels } : {}),
      ...(effort.defaultEffort ? { defaultEffort: effort.defaultEffort } : {}),
    }
  }).filter((model) => {
    if (!model.value || seen.has(model.value)) return false
    seen.add(model.value)
    return true
  })
}

/** ACP has no standard per-model effort list; Grok publishes one in the
 *  model's `_meta.reasoningEfforts`. Models without it take no effort. */
export function acpModelEfforts(model: Record<string, unknown>): { levels: string[]; defaultEffort?: string } {
  const meta = model._meta && typeof model._meta === 'object' ? model._meta as Record<string, unknown> : null
  const entries = Array.isArray(meta?.reasoningEfforts) ? meta.reasoningEfforts as Array<Record<string, unknown> | null> : []
  const levels: string[] = []
  let defaultEffort: string | undefined
  for (const entry of entries) {
    const value = typeof entry?.value === 'string' ? entry.value : typeof entry?.id === 'string' ? entry.id : null
    if (!value) continue
    levels.push(value)
    if (entry?.default === true) defaultEffort = value
  }
  if (!defaultEffort && typeof meta?.reasoningEffort === 'string' && levels.includes(meta.reasoningEffort)) defaultEffort = meta.reasoningEffort
  return { levels, ...(defaultEffort ? { defaultEffort } : {}) }
}

/** ACP session modes (`modes.availableModes`) as permission modes. ACP has
 *  no plan marker, so a mode whose id is `plan` is treated as the plan mode. */
export function acpPermissionModes(setup: unknown): HarnessPermissionMode[] {
  const modes = (setup as { modes?: { currentModeId?: unknown; availableModes?: unknown } } | null)?.modes
  if (!modes || !Array.isArray(modes.availableModes)) return []
  return (modes.availableModes as Array<Record<string, unknown> | null>).flatMap((mode): HarnessPermissionMode[] => {
    const value = typeof mode?.id === 'string' ? mode.id : null
    if (!value) return []
    return [{
      value,
      label: typeof mode?.name === 'string' && mode.name ? mode.name : value,
      ...(typeof mode?.description === 'string' && mode.description ? { description: mode.description } : {}),
      ...(value === modes.currentModeId ? { isDefault: true } : {}),
      ...(value === 'plan' ? { plan: true } : {}),
    }]
  })
}

/** The standard ACP session config option that carries reasoning effort. */
export function acpEffortConfigId(...sources: unknown[]): string | undefined {
  for (const source of sources) {
    const options = (source as { configOptions?: unknown } | null)?.configOptions
    if (!Array.isArray(options)) continue
    const option = options.find((o) => o && typeof o === 'object' && (o as Record<string, unknown>).category === 'thought_level') as Record<string, unknown> | undefined
    if (typeof option?.id === 'string') return option.id
  }
  return undefined
}

export function grokLatestFromCheck(output: string): string | null {
  try {
    const parsed = JSON.parse(output) as { latestVersion?: unknown }
    return typeof parsed.latestVersion === 'string' && parsed.latestVersion ? parsed.latestVersion : null
  } catch {
    return null
  }
}

export class AcpHarnessAdapter implements HarnessAdapter {
  readonly id: string
  readonly name: string
  readonly capabilities: HarnessCapabilities = {
    mcpServers: true, disallowedTools: false, systemPromptAppend: true,
    permissionModes: true, effort: true, commands: false, skills: true,
    agencies: false, modelSelection: 'turn', customModels: true,
    skillInvocation: 'none', approvals: true, commandPolicy: 'when-asked',
  }
  readonly maintenance: HarnessMaintenanceDescriptor
  readonly usage?: HarnessUsageReader
  readonly readLimits?: () => Promise<HarnessLimitSnapshot>
  get authentication(): HarnessAdapter['authentication'] {
    return { login: { ...this.config.login, label: t('harness.config.authenticate') } }
  }
  constructor(private config: AcpHarnessConfig) {
    Object.assign(this.capabilities, config.capabilities)
    this.id = config.id
    this.name = config.name
    const latestSelfVersion = config.latestSelfVersion
    this.maintenance = {
      binary: () => resolveBin(config.bin),
      selfUpdate: config.selfUpdate,
      npmPackage: config.npmPackage,
      latestSelfVersion: latestSelfVersion ? () => latestSelfVersion((args) => this.runCLI(args, { timeout: 15_000 })) : undefined,
    }
    this.usage = config.usage
    const readLimits = config.readLimits
    if (readLimits) this.readLimits = () => readLimits((args) => this.runCLI(args, { timeout: 15_000 }))
  }

  private bin(): string {
    const bin = resolveBin(this.config.bin)
    if (!bin) throw new Error(t('errors.acp.binaryNotFoundInstallOrConfigure', { name: this.name, binary: this.config.bin.fallbackBins[0] }))
    return bin
  }
  private async connect(cwd: string, env?: Record<string, string>, signal?: AbortSignal, onPermission?: AcpPermissionHandler) {
    const child = spawnHarnessProcess(this.bin(), this.config.args, { cwd, env, signal })
    const connection = new AcpConnection(child, onPermission)
    try {
      const initialized = await connection.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'agentkeeper', title: 'AgentKeeper', version: '0.1.0' },
      }) as Record<string, unknown>
      const authMethods = initialized.authMethods as Array<{ id?: string }> | undefined
      if (authMethods?.some((method) => method.id === this.config.authMethod)) {
        await connection.request('authenticate', { methodId: this.config.authMethod })
      }
      return { child, connection, initialized }
    } catch (error) {
      child.kill()
      throw error
    }
  }

  async *runSession(prompt: string, options: HarnessSessionOptions): AsyncIterable<HarnessEvent> {
    // Live sessions pass an empty prompt and deliver the user turn through
    // messageQueue; read it before spawning so an idle resume doesn't hold a process.
    let turnPrompt = options.messageQueue
      ? await nextPromptForTurn(options.messageQueue)
      : prompt
    if (turnPrompt === undefined) return
    const signal = options.abortController?.signal
    const onPermission = options.approvals ? acpPermissionHandler(options.approvals, options.cwd, signal) : undefined
    const mcp = await prepareAcpMcp(options.mcpServers)
    let child: ChildProcessWithoutNullStreams | undefined
    try {
      const connected = await this.connect(options.cwd, options.env, signal, onPermission)
      child = connected.child
      const { connection } = connected
      const { mcpCapabilities } = (connected.initialized.agentCapabilities ?? {}) as { mcpCapabilities?: { sse?: boolean } }
      const mcpServers = mcp.servers.filter((server) => server.type !== 'sse' || mcpCapabilities?.sse)
      const setup = await connection.request(options.resume ? 'session/load' : 'session/new', options.resume
        ? { sessionId: options.resume, cwd: options.cwd, mcpServers }
        : { cwd: options.cwd, mcpServers }) as Record<string, unknown>
      // session/load answers without a sessionId and replays the prior
      // conversation as session/update notifications before responding. That
      // history is already in the transcript, so drop it.
      if (options.resume) connection.updates.length = 0
      const sessionId = options.resume ?? (typeof setup.sessionId === 'string' ? setup.sessionId : undefined)
      if (!sessionId) throw new Error(t('errors.acp.didNotReturnASessionId', { name: this.name }))
      const model = options.model && sanitizeCustomModel(options.model)
      const modelChange = model && model !== 'default'
        ? await connection.request('session/set_model', { sessionId, modelId: model })
        : null
      if (options.effort) {
        // The model change can replace the option set, so prefer its answer.
        const configId = acpEffortConfigId(modelChange, setup)
        if (configId) await connection.request('session/set_config_option', { sessionId, configId, value: options.effort })
      }
      if (options.permissionMode && acpPermissionModes(setup).some((m) => m.value === options.permissionMode)) {
        await connection.request('session/set_mode', { sessionId, modeId: options.permissionMode })
      }
      yield { type: 'system', subtype: 'init', session_id: sessionId }
      let firstTurn = true
      while (!options.abortController?.signal.aborted) {
        const text = firstTurn && options.systemPrompt
          ? `${options.systemPrompt}\n\n${turnPrompt}`
          : turnPrompt
        firstTurn = false
        const completion = connection.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })
        let done = false
        // `.finally()` would re-reject on a derived promise nobody awaits, turning an
        // ACP error into an uncaught exception that kills the main process.
        const finish = () => { done = true; connection.pushUpdate({ method: '__done' }) }
        completion.then(finish, finish)
        let finalText = ''
        while (!done || connection.updates.length) {
          const message = await connection.takeUpdate()
          if (message.method === '__done') continue
          const update = message.params?.update as Record<string, unknown> | undefined
          if (message.method === 'session/update' && update?.sessionUpdate === 'agent_message_chunk') {
            const content = update.content as { type?: string; text?: string } | undefined
            if (content?.text) {
              finalText += content.text
              yield { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: content.text } }, session_id: sessionId }
            }
          } else yield { type: 'stream_event', provider: this.id, event: message }
        }
        await completion
        yield { type: 'assistant', session_id: sessionId, message: { role: 'assistant', content: [{ type: 'text', text: finalText }], model: options.model } }
        yield { type: 'result', subtype: 'success', session_id: sessionId, result: finalText }

        if (!options.messageQueue) return
        const nextPrompt = await nextPromptForTurn(options.messageQueue)
        if (nextPrompt === undefined) return
        turnPrompt = nextPrompt
      }
    } finally {
      child?.kill()
      await mcp.close()
    }
  }

  async runPrompt(prompt: string, options: HarnessSessionOptions) {
    let result = ''
    for await (const event of this.runSession(prompt, options)) if (event.type === 'result' && typeof event.result === 'string') result = event.result
    return result
  }
  async getSupportedModels(): Promise<HarnessModelInfo[]> {
    const fallback = { value: this.config.defaultModel, label: this.config.defaultModel === 'grok-build' ? 'Grok Build' /* i18n-ignore: product name */ : t('harness.errors.defaultModel'), provider: this.config.provider, isDefault: true }
    const { child, connection, initialized } = await this.connect(process.cwd())
    try {
      if (this.id === 'cursor') {
        const result = await connection.request('cursor/list_available_models', {})
        return modelsFromAcp(result, fallback)
      }
      const setup = await connection.request('session/new', { cwd: process.cwd(), mcpServers: [] }) as Record<string, unknown>
      return modelsFromAcp(setup.models ?? initialized.models, fallback)
    } finally { child.kill() }
  }
  async getPermissionModes(): Promise<HarnessPermissionMode[]> {
    const { child, connection } = await this.connect(process.cwd())
    try {
      return acpPermissionModes(await connection.request('session/new', { cwd: process.cwd(), mcpServers: [] }))
    } finally { child.kill() }
  }

  // ACP defines no on-disk transcript format, but session/load obliges the
  // agent to replay the whole conversation as session/update notifications
  // before it responds — so history comes from the agent, whatever its storage.
  async readTranscriptUpdates(sessionId: string, cwd: string): Promise<unknown[] | null> {
    if (!/^[\w-]+$/.test(sessionId)) return null
    if (this.config.updatesFile) {
      const updates = await readAcpUpdatesFile(this.config.updatesFile(sessionId, cwd))
      if (updates) return updates
    }
    return this.loadTranscriptUpdates(sessionId, cwd)
  }

  private async loadTranscriptUpdates(sessionId: string, cwd: string): Promise<unknown[] | null> {
    let child: ChildProcessWithoutNullStreams | undefined
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(t('errors.acp.sessionLoadTimedOut', { name: this.name }))), ACP_LOAD_TIMEOUT_MS)
    })
    const load = async (): Promise<unknown[] | null> => {
      const connected = await this.connect(cwd)
      child = connected.child
      const capabilities = connected.initialized.agentCapabilities as { loadSession?: boolean } | undefined
      if (!capabilities?.loadSession) return null
      await connected.connection.request('session/load', { sessionId, cwd, mcpServers: [] })
      return connected.connection.updates
        .filter((message) => message.method === 'session/update' && message.params?.sessionId === sessionId)
        .map((message) => message.params?.update)
    }
    try {
      return await Promise.race([load(), timeout])
    } catch (error) {
      console.warn(`[acp] ${this.name} transcript load failed for ${sessionId}:`, error)
      return null
    } finally {
      clearTimeout(timer)
      child?.kill()
    }
  }
  getSessionsRoot() { return path.join(os.homedir(), `.${this.id}`, this.id === 'copilot' ? 'session-state' : 'sessions') }
  // Cursor and Grok expose no verified native command registration contract.
  getCommandLocations(_scope: 'project' | 'global', _projectPath?: string) { return [] }
  getSkillLocations(scope: 'project' | 'global', projectPath?: string) {
    const canonical = scope === 'project'
      ? path.join(projectPath!, '.agents', 'skills')
      : path.join(os.homedir(), '.agents', 'skills')
    if (this.id === 'cursor') {
      const native = scope === 'project'
        ? path.join(projectPath!, '.cursor', 'skills')
        : path.join(os.homedir(), '.cursor', 'skills')
      return [
        { path: native, kind: 'native' as const },
        { path: canonical, kind: 'compatible' as const, canonical: true },
        { path: scope === 'project' ? path.join(projectPath!, '.claude', 'skills') : path.join(os.homedir(), '.claude', 'skills'), kind: 'compatible' as const },
        { path: scope === 'project' ? path.join(projectPath!, '.codex', 'skills') : path.join(os.homedir(), '.codex', 'skills'), kind: 'compatible' as const },
      ]
    }
    if (this.id === 'grok') {
      const grokRoot = process.env['GROK_HOME'] || path.join(os.homedir(), '.grok')
      const native = scope === 'project'
        ? path.join(projectPath!, '.grok', 'skills')
        : path.join(grokRoot, 'skills')
      // Grok reads ~/.agents/skills globally, but project .agents/skills still
      // needs a per-skill link in its native root.
      return scope === 'global'
        ? [
            { path: native, kind: 'native' as const },
            { path: canonical, kind: 'compatible' as const, canonical: true },
            { path: path.join(os.homedir(), '.claude', 'skills'), kind: 'compatible' as const },
          ]
        : [
            { path: native, kind: 'native' as const },
            { path: path.join(projectPath!, '.claude', 'skills'), kind: 'compatible' as const },
          ]
    }
    return [{ path: canonical, kind: 'native' as const, canonical: true }]
  }
  getPluginsDir() { return path.join(os.homedir(), `.${this.id}`, 'plugins') }
  getSettingsPath() { return path.join(os.homedir(), `.${this.id}`, 'config.json') }
  encodeCwd(cwd: string) { return cwd.replaceAll('/', '-') }
  async runCLI(args: string[], options?: HarnessCLIOptions) { return (await execFileAsync(this.bin(), args, { cwd: options?.cwd, env: { ...process.env, ...options?.env }, timeout: options?.timeout })).stdout }
  async resolveAuth(): Promise<HarnessAuth> { return { type: 'cli' } }
  async probeAuthDetail(): Promise<HarnessAuthDetail> {
    if (!this.config.probeAuth) return { type: 'cli', status: 'unknown', detail: t('harness.auth.reliesOnOwnLogin', { name: this.name }) }
    try {
      return await this.config.probeAuth((args) => this.runCLI(args, { timeout: 10_000 }))
    } catch (error) {
      return { type: 'cli', status: 'unknown', detail: error instanceof Error ? error.message : String(error) }
    }
  }
  async probeAvailability(): Promise<HarnessAvailability> { try { await this.runCLI(['--version']); return { available: true } } catch (error) { return { available: false, reason: error instanceof Error ? error.message : String(error) } } }
}

export const cursorHarness = new AcpHarnessAdapter({ id: 'cursor', name: 'Cursor', bin: { harnessId: 'cursor', fallbackBins: ['cursor-agent'], envVar: 'CURSOR_AGENT_BIN' }, args: ['acp'], authMethod: 'cursor_login', defaultModel: 'default', provider: 'Cursor', login: { command: 'cursor-agent', args: ['login'] },
  // Read the status text even when the command exits non-zero.
  probeAuth: async (runCLI) => cursorAuthFromStatus(await runCLI(['status']).catch((e: { stdout?: string }) => e.stdout ?? '')),
  // Cursor publishes no version feed, so its updater runs blind.
  selfUpdate: { args: ['update'], owns: (realPath) => realPath.includes('/cursor-agent/') },
})
export const grokHarness = new AcpHarnessAdapter({ id: 'grok', name: 'Grok', bin: { harnessId: 'grok', fallbackBins: ['grok'], envVar: 'GROK_BIN' }, args: ['agent', 'stdio'], authMethod: 'cached_token', defaultModel: 'grok-build', provider: 'xAI', login: { command: 'grok', args: ['login'] },
  usage: grokUsageReader(),
  probeAuth: async () => grokAuthDetail(),
  // `grok update` routes through whichever installer laid the CLI down.
  selfUpdate: { args: ['update'], owns: () => true },
  latestSelfVersion: async (runCLI) => grokLatestFromCheck(await runCLI(['update', '--check', '--json'])),
  updatesFile: (sessionId, cwd) => path.join(process.env['GROK_HOME'] || path.join(os.homedir(), '.grok'), 'sessions', encodeURIComponent(cwd), sessionId, 'updates.jsonl') })

// Copilot uses its existing CLI login; do not initiate interactive OAuth over ACP.
export const copilotHarness = new AcpHarnessAdapter({
  id: 'copilot', name: 'GitHub Copilot',
  bin: { harnessId: 'copilot', fallbackBins: ['copilot'], envVar: 'COPILOT_BIN' },
  npmPackage: '@github/copilot',
  args: ['--acp', '--stdio'], defaultModel: 'default', provider: 'GitHub Copilot',
  login: { command: 'copilot', args: ['login'] },
  capabilities: { effort: false, skills: false, customModels: false },
})
