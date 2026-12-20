import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { HarnessLimitSnapshot, HarnessAdapter, HarnessMaintenanceDescriptor, HarnessAuth, HarnessAuthDetail, HarnessAvailability, HarnessCapabilities, HarnessCLIOptions, HarnessEvent, HarnessModelInfo, HarnessPermissionMode, HarnessSessionOptions } from '@agentkeeper/core'
import { sanitizeCustomModel } from '@agentkeeper/core'
import { resolveBin, type BinConfig } from './bin'
import { jsonLines, spawnHarnessProcess, waitForExit } from './cli-process'
import { resolveHarnessEnvironment, resolveHarnessPath } from './configuration'
import { withCodexAppServer } from './codex-app-server'
import { CODEX_FULL_ACCESS, codexAppServerTurns, runCodexAppServerSession } from './codex-turns'
import { prepareCodexMcp } from './codex-mcp'
import { cliFlagChoices } from './cli-help'
import { codexLimitsFromAppServer, codexUsageReader, readCodexLimits, requestCodexRateLimits } from './codex-usage'
import { t } from '../translate'
import type { MessageKey } from '../../shared/i18n/messages'

const execFileAsync = promisify(execFile)
const CODEX_BIN: BinConfig = { harnessId: 'codex', fallbackBins: ['codex'], envVar: 'CODEX_BIN' }

interface CodexImageInput {
  mediaType: string
  data: string
}

interface CodexTurnInput {
  prompt: string
  images: CodexImageInput[]
}

export function codexStandaloneHome(realPath: string): string | null {
  const index = realPath.indexOf('/packages/standalone/')
  return index > 0 ? realPath.slice(0, index) : null
}

export class CodexHarnessAdapter implements HarnessAdapter {
  readonly id = 'codex'
  readonly name = 'Codex'
  readonly usage = codexUsageReader(() => this.getSessionsRoot())
  async readLimits(): Promise<HarnessLimitSnapshot> {
    try {
      const live = codexLimitsFromAppServer(await requestCodexRateLimits(this.bin(), await resolveHarnessEnvironment(this)), Date.now())
      if (live) return live
      throw new Error(t('errors.codex.codexReturnedNoPlanLimits'))
    } catch (error) {
      // Builds without `account/rateLimits/read` only report limits in rollout logs.
      const logged = await readCodexLimits(this.getSessionsRoot())
      return logged.available ? logged : { ...logged, reason: error instanceof Error ? error.message : String(error) }
    }
  }
  get capabilities(): HarnessCapabilities {
    return {
      mcpServers: true, disallowedTools: false, systemPromptAppend: true,
      permissionModes: true, effort: true, commands: false, skills: true,
      agencies: false, modelSelection: 'turn', customModels: true,
      skillInvocation: 'sigil',
      ...(codexAppServerTurns() ? { approvals: true, commandPolicy: 'when-asked' as const } : {}),
    }
  }
  get configuration() {
    return {
      fields: [
        { id: 'home', label: t('harness.config.codexHome'), type: 'path' as const, env: 'CODEX_HOME', placeholder: '~/.codex', description: t('harness.config.codexHomeHint') },
        { id: 'apiKey', label: t('harness.config.openaiApiKey'), type: 'secret' as const, secret: true as const, env: 'OPENAI_API_KEY', placeholder: 'sk-…', description: t('harness.config.apiKeyHint') }, // i18n-ignore: key format
      ],
    }
  }
  get authentication() {
    return { login: { command: 'codex', args: ['login'], label: t('harness.config.authenticate') } }
  }
  readonly maintenance: HarnessMaintenanceDescriptor = {
    binary: () => resolveBin(CODEX_BIN),
    npmPackage: '@openai/codex',
    selfUpdate: {
      args: ['update'],
      owns: (realPath) => codexStandaloneHome(realPath) !== null,
      // The standalone updater finds its install through CODEX_HOME; a profile
      // home configured for sessions may not be the one that owns the binary.
      env: (realPath) => ({ CODEX_HOME: codexStandaloneHome(realPath)! }),
    },
  }

  private bin(): string {
    const bin = resolveBin(CODEX_BIN)
    if (!bin) throw new Error(t('errors.codex.codexBinaryNotFoundInstallCodex'))
    return bin
  }

  private args(prompt: string, options: HarnessSessionOptions, imagePaths: string[] = []): string[] {
    const args = ['exec']
    if (options.resume) args.push('resume', options.resume)
    args.push('--json', '--skip-git-repo-check')
    if (options.purpose === 'composer-prediction') {
      args.push('--sandbox', 'read-only', '--ephemeral')
    } else if (options.permissionMode && options.permissionMode !== CODEX_FULL_ACCESS) {
      args.push('--sandbox', options.permissionMode)
    } else {
      // `exec` cannot surface approval prompts, so full access also skips them.
      args.push('--dangerously-bypass-approvals-and-sandbox')
    }
    const model = options.model && sanitizeCustomModel(options.model)
    if (model && model !== 'default') args.push('--model', model)
    if (options.effort) args.push('--config', `model_reasoning_effort=${JSON.stringify(options.effort)}`)
    for (const imagePath of imagePaths) args.push('--image', imagePath)
    // Native developer instructions stay separate from user history, including
    // exec resume. Reapply configuration when launching each CLI process.
    if (options.systemPrompt) args.push('--config', `developer_instructions=${JSON.stringify(options.systemPrompt)}`)
    // `codex exec --image` accepts one or more paths, so without an option
    // terminator it consumes the positional prompt as another image path.
    args.push('--', prompt)
    return args
  }

  async *runSession(prompt: string, options: HarnessSessionOptions): AsyncIterable<HarnessEvent> {
    const env = await resolveHarnessEnvironment(this, options.env)
    if (codexAppServerTurns() && options.purpose !== 'composer-prediction') {
      yield* this.runAppServerSession(prompt, options, env)
      return
    }
    let turn = options.messageQueue
      ? await nextCodexTurnForTurn(options.messageQueue)
      : { prompt, images: [] }
    if (turn === undefined) return
    let resume = options.resume

    // Codex exec is one process per turn. Keep the adapter iterable alive
    // across queued turns and resume each new process onto the same thread so
    // its messageQueue contract matches the long-lived harnesses.
    while (!options.abortController?.signal.aborted) {
      const stagedImages = await stageCodexImages(turn.images)
      let mcp: Awaited<ReturnType<typeof prepareCodexMcp>> | undefined
      let stderr = ''
      let sessionId = resume
      let finalText = ''
      let providerError: string | undefined
      let outcome: { error: Error | null } | undefined
      // Codex also emits `error` while it retries a dropped stream, so only a
      // `turn.failed` or a non-zero exit means the turn actually failed.
      let turnFailed = false
      try {
        mcp = await prepareCodexMcp(options.mcpServers)
        const child = spawnHarnessProcess(this.bin(), [...mcp.args, ...this.args(turn.prompt, { ...options, resume }, stagedImages.paths)], { cwd: options.cwd, env, signal: options.abortController?.signal })
        // A prompt is always supplied as an argument. Closing stdin prevents the
        // CLI from silently waiting for input if the prompt is empty or rejected.
        child.stdin.end()
        child.stderr.setEncoding('utf8')
        child.stderr.on('data', (chunk: string) => { stderr += chunk })
        // Attach exit listeners before reading stdout: short-lived failures can
        // otherwise exit before waitForExit subscribes and leave the UI hanging.
        const exit = waitForExit(child).then(
          () => ({ error: null as Error | null }),
          (error: unknown) => ({ error: error instanceof Error ? error : new Error(String(error)) }),
        )
        for await (const raw of jsonLines(child.stdout)) {
          const event = raw as { type?: string; thread_id?: string; message?: string; error?: { message?: string }; item?: { type?: string; text?: string } }
          const failure = codexFailureMessage(event)
          if (failure && (event.type === 'turn.failed' || !providerError)) providerError = failure
          if (event.type === 'turn.failed') turnFailed = true
          if (event.type === 'thread.started') {
            sessionId = event.thread_id
            yield { type: 'system', subtype: 'init', session_id: sessionId }
          } else if (event.type === 'item.completed' && event.item?.type === 'agent_message') {
            finalText = event.item.text ?? ''
            yield { type: 'assistant', session_id: sessionId, message: { role: 'assistant', content: [{ type: 'text', text: finalText }], model: options.model } }
          } else {
            yield { type: 'stream_event', provider: 'codex', event: raw }
          }
        }
        outcome = await exit
      } finally {
        await mcp?.close()
        await stagedImages.cleanup()
      }
      if (!outcome || outcome.error || turnFailed) {
        const detail = providerError ?? meaningfulStderr(stderr)
        const base = outcome?.error?.message ?? t('harness.errors.codexTurnFailed')
        throw new Error(detail ? `${base}: ${detail}` : base)
      }
      yield { type: 'result', subtype: 'success', session_id: sessionId, result: finalText }

      if (!options.messageQueue) return
      resume = sessionId
      const nextTurn = await nextCodexTurnForTurn(options.messageQueue)
      if (nextTurn === undefined) return
      turn = nextTurn
    }
  }

  private async *runAppServerSession(prompt: string, options: HarnessSessionOptions, env: Record<string, string>): AsyncIterable<HarnessEvent> {
    let cleanup: (() => Promise<void>) | null = null
    const release = async () => { await cleanup?.(); cleanup = null }
    const mcp = await prepareCodexMcp(options.mcpServers)
    try {
      yield* runCodexAppServerSession({
        configArgs: mcp.args,
        bin: this.bin(),
        env,
        options,
        nextTurn: async (first) => {
          await release()
          const turn = first && !options.messageQueue
            ? { prompt, images: [] }
            : options.messageQueue ? await nextCodexTurnForTurn(options.messageQueue) : undefined
          if (!turn) return undefined
          const staged = await stageCodexImages(turn.images)
          cleanup = staged.cleanup
          return { prompt: turn.prompt, imagePaths: staged.paths }
        },
      })
    } finally {
      await release()
      await mcp.close()
    }
  }

  async runPrompt(prompt: string, options: HarnessSessionOptions): Promise<string> {
    let text = ''
    for await (const event of this.runSession(prompt, options)) {
      if (event.type === 'result' && typeof event.result === 'string') text = event.result
    }
    return text
  }

  async getSupportedModels(): Promise<HarnessModelInfo[]> {
    const env = await resolveHarnessEnvironment(this)
    return withCodexAppServer(this.bin(), env, async (call) => {
      const pages: unknown[] = []
      let cursor: string | null = null
      do {
        const result = await call('model/list', cursor ? { cursor } : {}) as { data?: unknown[]; nextCursor?: string | null } | undefined
        pages.push(...(result?.data ?? []))
        cursor = result?.nextCursor ?? null
      } while (cursor)
      return codexModelsFromList(pages)
    })
  }

  async getPermissionModes(): Promise<HarnessPermissionMode[]> {
    return codexPermissionModes(await this.runCLI(['exec', '--help'], { timeout: 10_000 }))
  }

  getSessionsRoot(): string { return path.join(resolveHarnessPath(this, 'home', path.join(os.homedir(), '.codex')), 'sessions') }
  // Codex custom prompts are not treated as verified native slash commands.
  getCommandLocations(_scope: 'project' | 'global', _projectPath?: string) { return [] }
  getSkillLocations(scope: 'project' | 'global', projectPath?: string) {
    const canonical = scope === 'project'
      ? path.join(projectPath!, '.agents', 'skills')
      : path.join(os.homedir(), '.agents', 'skills')
    if (scope === 'project') {
      return [{ path: canonical, kind: 'native' as const, canonical: true }]
    }
    const codexRoot = resolveHarnessPath(this, 'home', path.join(os.homedir(), '.codex'))
    return [
      { path: canonical, kind: 'native' as const, canonical: true },
      { path: path.join(codexRoot, 'skills'), kind: 'compatible' as const },
    ]
  }
  getPluginsDir() { return path.join(os.homedir(), '.codex', 'plugins') }
  getSettingsPath() { return path.join(os.homedir(), '.codex', 'config.toml') }
  encodeCwd(cwd: string) { return cwd.replaceAll('/', '-') }
  async runCLI(args: string[], options?: HarnessCLIOptions) { const env = await resolveHarnessEnvironment(this, options?.env); return (await execFileAsync(this.bin(), args, { cwd: options?.cwd, env: { ...process.env, ...env }, timeout: options?.timeout })).stdout }
  async resolveAuth(): Promise<HarnessAuth> { return { type: 'cli' } }
  async probeAuthDetail(): Promise<HarnessAuthDetail> {
    try { await this.runCLI(['login', 'status'], { timeout: 5_000 }); return { type: 'cli', status: 'authenticated', detail: t('harness.auth.codexLoginConfigured') } }
    catch { return { type: 'cli', status: 'unauthenticated', detail: t('harness.auth.codexNotAuthenticated') } }
  }
  async probeAvailability(): Promise<HarnessAvailability> {
    try { await this.runCLI(['--version']); return { available: true } }
    catch (error) { return { available: false, reason: error instanceof Error ? error.message : String(error) } }
  }
}

const CODEX_SANDBOX_TEXT: Record<string, { label: MessageKey; description: MessageKey }> = {
  'read-only': { label: 'harness.permission.codex.readOnly', description: 'harness.permission.codex.readOnlyHint' },
  'workspace-write': { label: 'harness.permission.codex.workspaceWrite', description: 'harness.permission.codex.workspaceWriteHint' },
  [CODEX_FULL_ACCESS]: { label: 'harness.permission.codex.fullAccess', description: 'harness.permission.codex.fullAccessHint' },
}

/** Sandbox policies from `codex exec --help`. Full access is the default to
 *  match how AgentKeeper ran Codex before the choice existed. */
export function codexPermissionModes(help: string): HarnessPermissionMode[] {
  return cliFlagChoices(help, '--sandbox').map((value) => ({
    value,
    label: CODEX_SANDBOX_TEXT[value] ? t(CODEX_SANDBOX_TEXT[value].label) : value,
    ...(CODEX_SANDBOX_TEXT[value] ? { description: t(CODEX_SANDBOX_TEXT[value].description) } : {}),
    ...(value === CODEX_FULL_ACCESS ? { isDefault: true } : {}),
  }))
}

/** Maps the app-server `model/list` catalog — the same list `codex`'s own
 *  /model picker shows, including each model's effort levels and default. */
export function codexModelsFromList(entries: unknown[]): HarnessModelInfo[] {
  return entries.flatMap((entry): HarnessModelInfo[] => {
    const m = entry && typeof entry === 'object' ? entry as Record<string, unknown> : null
    const value = typeof m?.['model'] === 'string' ? m['model'] : typeof m?.['id'] === 'string' ? m['id'] : null
    if (!m || !value || m['hidden'] === true) return []
    const effortLevels = (Array.isArray(m['supportedReasoningEfforts']) ? m['supportedReasoningEfforts'] : [])
      .map((e) => (e && typeof e === 'object' ? (e as Record<string, unknown>)['reasoningEffort'] : undefined))
      .filter((e): e is string => typeof e === 'string' && e.length > 0)
    const defaultEffort = typeof m['defaultReasoningEffort'] === 'string' && effortLevels.includes(m['defaultReasoningEffort'])
      ? m['defaultReasoningEffort']
      : undefined
    return [{
      value,
      label: typeof m['displayName'] === 'string' && m['displayName'] ? m['displayName'] : value,
      ...(typeof m['description'] === 'string' && m['description'] ? { description: m['description'] } : {}),
      provider: 'OpenAI',
      supportsEffort: effortLevels.length > 0,
      ...(effortLevels.length ? { effortLevels } : {}),
      ...(defaultEffort ? { defaultEffort } : {}),
      ...(m['isDefault'] === true ? { isDefault: true } : {}),
    }]
  })
}

/** AgentKeeper feeds live-session turns through messageQueue. Each Codex exec
 * process consumes one queued user message; runSession resumes another process
 * for later turns while keeping the adapter stream alive. */
export async function promptForTurn(
  fallback: string,
  messageQueue?: HarnessSessionOptions['messageQueue'],
): Promise<string> {
  if (!messageQueue) return fallback
  return (await nextPromptForTurn(messageQueue)) ?? fallback
}

export async function nextPromptForTurn(
  messageQueue: NonNullable<HarnessSessionOptions['messageQueue']>,
): Promise<string | undefined> {
  const turn = await nextCodexTurnForTurn(messageQueue)
  return turn?.prompt
}

export function extractText(content: unknown): string {
  return extractCodexTurn(content).prompt
}

export function extractCodexTurn(content: unknown): CodexTurnInput {
  if (typeof content === 'string') return { prompt: content, images: [] }
  if (!Array.isArray(content)) return { prompt: '', images: [] }
  const prompt = content.flatMap((block) => {
    if (!block || typeof block !== 'object') return []
    const value = block as Record<string, unknown>
    return value['type'] === 'text' && typeof value['text'] === 'string'
      ? [value['text']]
      : []
  })
    .join('\n')
  const images = content.flatMap((block): CodexImageInput[] => {
    if (!block || typeof block !== 'object') return []
    const value = block as Record<string, unknown>
    if (value['type'] !== 'image' || !value['source'] || typeof value['source'] !== 'object') return []
    const source = value['source'] as Record<string, unknown>
    if (source['type'] !== 'base64' || typeof source['media_type'] !== 'string' || typeof source['data'] !== 'string') return []
    return [{ mediaType: source['media_type'], data: source['data'] }]
  })
  return { prompt, images }
}

export async function nextCodexTurnForTurn(
  messageQueue: NonNullable<HarnessSessionOptions['messageQueue']>,
): Promise<CodexTurnInput | undefined> {
  const next = await messageQueue[Symbol.asyncIterator]().next()
  return next.done ? undefined : extractCodexTurn(next.value.message?.content)
}

function imageExtension(mediaType: string): string {
  switch (mediaType.toLowerCase()) {
    case 'image/jpeg': return 'jpg'
    case 'image/gif': return 'gif'
    case 'image/webp': return 'webp'
    default: return 'png'
  }
}

async function stageCodexImages(images: CodexImageInput[]): Promise<{ paths: string[]; cleanup: () => Promise<void> }> {
  if (images.length === 0) return { paths: [], cleanup: async () => {} }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'agentkeeper-codex-images-'))
  try {
    const paths = await Promise.all(images.map(async (image, index) => {
      const filePath = path.join(directory, `image-${index + 1}.${imageExtension(image.mediaType)}`)
      await fs.writeFile(filePath, Buffer.from(image.data, 'base64'))
      return filePath
    }))
    return {
      paths,
      cleanup: () => fs.rm(directory, { recursive: true, force: true }),
    }
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true })
    throw error
  }
}

/** Codex reports the real failure (usage limits, auth, API errors) as JSON
 * events on stdout; stderr only carries its stdin banner. `turn.failed` is
 * terminal and wins over interim `error` events. */
export function codexFailureMessage(event: { type?: string; message?: string; error?: { message?: string } }): string | undefined {
  if (event.type === 'turn.failed') return event.error?.message?.trim() || t('harness.errors.turnFailed')
  if (event.type === 'error' && typeof event.message === 'string') return event.message.trim() || undefined
  return undefined
}

const STDERR_NOISE = /^Reading (prompt|additional input) from stdin\.*$/i

export function meaningfulStderr(stderr: string): string {
  return stderr.split('\n').map((line) => line.trim()).filter((line) => line && !STDERR_NOISE.test(line)).join('\n')
}
