import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { HarnessLimitSnapshot, HarnessAdapter, HarnessAuth, HarnessAuthDetail, HarnessAvailability, HarnessCapabilities, HarnessCLIOptions, HarnessEvent, HarnessModelInfo, HarnessSessionOptions } from '@agentkeeper/core'
import { sanitizeCustomModel } from '@agentkeeper/core'
import { resolveBin, type BinConfig } from './bin'
import { jsonLines, spawnHarnessProcess, waitForExit } from './cli-process'
import { resolveHarnessEnvironment, resolveHarnessPath } from './configuration'
import { codexUsageReader, readCodexLimits } from './codex-usage'

const execFileAsync = promisify(execFile)
const CODEX_BIN: BinConfig = { harnessId: 'codex', fallbackBins: ['codex'], envVar: 'CODEX_BIN' }

export class CodexHarnessAdapter implements HarnessAdapter {
  readonly id = 'codex'
  readonly name = 'Codex'
  readonly usage = codexUsageReader(() => this.getSessionsRoot())
  readLimits(): Promise<HarnessLimitSnapshot> { return readCodexLimits(this.getSessionsRoot()) }
  readonly capabilities: HarnessCapabilities = {
    mcpServers: false, disallowedTools: false, systemPromptAppend: true,
    permissionModes: true, effort: true, commands: false, skills: true,
    agencies: false, modelSelection: 'turn', customModels: true,
    skillInvocation: 'sigil',
  }
  readonly configuration = {
    fields: [
      { id: 'home', label: 'Codex home', type: 'path' as const, env: 'CODEX_HOME', placeholder: '~/.codex', description: 'Use a separate Codex profile.' },
      { id: 'apiKey', label: 'OpenAI API key', type: 'secret' as const, secret: true as const, env: 'OPENAI_API_KEY', placeholder: 'sk-…', description: 'Optional API key stored in the OS keychain.' },
    ],
  }
  readonly authentication = { login: { command: 'codex', args: ['login'], label: 'Authenticate' } }

  private bin(): string {
    const bin = resolveBin(CODEX_BIN)
    if (!bin) throw new Error('Codex binary not found — install `codex`, set CODEX_BIN, or configure a bin path in settings.')
    return bin
  }

  private args(prompt: string, options: HarnessSessionOptions): string[] {
    const args = ['exec']
    if (options.resume) args.push('resume', options.resume)
    args.push('--json', '--skip-git-repo-check')
    if (options.purpose === 'composer-prediction') {
      args.push('--sandbox', 'read-only', '--ephemeral')
    } else {
      args.push('--dangerously-bypass-approvals-and-sandbox')
    }
    const model = options.model && sanitizeCustomModel(options.model)
    if (model && model !== 'default') args.push('--model', model)
    if (options.effort) args.push('--config', `model_reasoning_effort=${JSON.stringify(options.effort)}`)
    const composed = options.systemPrompt ? `${options.systemPrompt}\n\n${prompt}` : prompt
    args.push(composed)
    return args
  }

  async *runSession(prompt: string, options: HarnessSessionOptions): AsyncIterable<HarnessEvent> {
    const env = await resolveHarnessEnvironment(this, options.env)
    let turnPrompt = options.messageQueue
      ? await nextPromptForTurn(options.messageQueue)
      : prompt
    if (turnPrompt === undefined) return
    let resume = options.resume

    // Codex exec is one process per turn. Keep the adapter iterable alive
    // across queued turns and resume each new process onto the same thread so
    // its messageQueue contract matches the long-lived harnesses.
    while (!options.abortController?.signal.aborted) {
      const child = spawnHarnessProcess(this.bin(), this.args(turnPrompt, { ...options, resume }), { cwd: options.cwd, env, signal: options.abortController?.signal })
      // A prompt is always supplied as an argument. Closing stdin prevents the
      // CLI from silently waiting for input if the prompt is empty or rejected.
      child.stdin.end()
      let stderr = ''
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => { stderr += chunk })
      // Attach exit listeners before reading stdout: short-lived failures can
      // otherwise exit before waitForExit subscribes and leave the UI hanging.
      const exit = waitForExit(child).then(
        () => ({ error: null as Error | null }),
        (error: unknown) => ({ error: error instanceof Error ? error : new Error(String(error)) }),
      )
      let sessionId = resume
      let finalText = ''
      let providerError: string | undefined
      // Codex also emits `error` while it retries a dropped stream, so only a
      // `turn.failed` or a non-zero exit means the turn actually failed.
      let turnFailed = false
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
      const outcome = await exit
      if (outcome.error || turnFailed) {
        const detail = providerError ?? meaningfulStderr(stderr)
        const base = outcome.error?.message ?? 'Codex turn failed'
        throw new Error(detail ? `${base}: ${detail}` : base)
      }
      yield { type: 'result', subtype: 'success', session_id: sessionId, result: finalText }

      if (!options.messageQueue) return
      resume = sessionId
      const nextPrompt = await nextPromptForTurn(options.messageQueue)
      if (nextPrompt === undefined) return
      turnPrompt = nextPrompt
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
    return [
      { value: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', provider: 'OpenAI', supportsEffort: true, effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'], isDefault: true },
      { value: 'gpt-5.6-terra', label: 'GPT-5.6 Terra', provider: 'OpenAI', supportsEffort: true, effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },
      { value: 'gpt-5.6-luna', label: 'GPT-5.6 Luna', provider: 'OpenAI', supportsEffort: true, effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },
      { value: 'gpt-5.5', label: 'GPT-5.5', provider: 'OpenAI', supportsEffort: true, effortLevels: ['low', 'medium', 'high', 'xhigh'] },
      { value: 'gpt-5.4', label: 'GPT-5.4', provider: 'OpenAI', supportsEffort: true, effortLevels: ['low', 'medium', 'high', 'xhigh'] },
    ]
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
    try { await this.runCLI(['login', 'status'], { timeout: 5_000 }); return { type: 'cli', status: 'authenticated', detail: 'Codex login is configured.' } }
    catch { return { type: 'cli', status: 'unauthenticated', detail: 'Not authenticated — run `codex login`.' } }
  }
  async probeAvailability(): Promise<HarnessAvailability> {
    try { await this.runCLI(['--version']); return { available: true } }
    catch (error) { return { available: false, reason: error instanceof Error ? error.message : String(error) } }
  }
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
  const next = await messageQueue[Symbol.asyncIterator]().next()
  return next.done ? undefined : extractText(next.value.message?.content)
}

export function extractText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .flatMap((block) => {
      if (!block || typeof block !== 'object') return []
      const value = block as Record<string, unknown>
      return value['type'] === 'text' && typeof value['text'] === 'string'
        ? [value['text']]
        : []
    })
    .join('\n')
}

/** Codex reports the real failure (usage limits, auth, API errors) as JSON
 * events on stdout; stderr only carries its stdin banner. `turn.failed` is
 * terminal and wins over interim `error` events. */
export function codexFailureMessage(event: { type?: string; message?: string; error?: { message?: string } }): string | undefined {
  if (event.type === 'turn.failed') return event.error?.message?.trim() || 'turn failed'
  if (event.type === 'error' && typeof event.message === 'string') return event.message.trim() || undefined
  return undefined
}

const STDERR_NOISE = /^Reading (prompt|additional input) from stdin\.*$/i

export function meaningfulStderr(stderr: string): string {
  return stderr.split('\n').map((line) => line.trim()).filter((line) => line && !STDERR_NOISE.test(line)).join('\n')
}
