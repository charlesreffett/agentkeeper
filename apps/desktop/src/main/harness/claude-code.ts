import path from 'node:path'
import os from 'node:os'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { HarnessLimitSnapshot, HarnessAdapter, HarnessMaintenanceDescriptor, HarnessAuth, HarnessAuthDetail, HarnessAvailability, HarnessCapabilities, HarnessCLIOptions, HarnessEvent, HarnessModelInfo, HarnessPermissionMode, HarnessPluginInvocable, HarnessSessionOptions } from '@agentkeeper/core'
import { sanitizeCustomModel } from '@agentkeeper/core'
import { resolveClaudeAuth, harnessSecrets } from '../secrets'
import { resolveHarnessEnvironment, resolveHarnessPath } from './configuration'
import { resolveBin, type BinConfig } from './bin'
import { isMissingBinary } from './diagnostics'
import { claudeUsageReader } from './claude-usage'
import { claudeLimitsFromUsage } from './claude-limits'
import { parseSkillFrontmatter } from '../skill-frontmatter'
import { cliFlagChoices } from './cli-help'
import { t } from '../translate'
import { DEFAULT_APPROVAL_TIMEOUT_MS } from '../approval-broker'
import { APPROVAL_SERVER, APPROVAL_TOOL_NAME, SubagentTracker, claudeDenyRules, claudeModeAsks, createClaudeApprovalServer } from './claude-approvals'
import type { MessageKey } from '../../shared/i18n/messages'

const execFileAsync = promisify(execFile)

/** Where the claude binary comes from — resolved per spawn so a settings/env
 *  override applies on the next call without an app restart. */
const CLAUDE_BIN: BinConfig = {
  harnessId: 'claude-code',
  fallbackBins: ['claude'],
  envVar: 'CLAUDE_BIN',
}

/** SDK seam for the session subprocess — the SDK hardcodes the `claude` command
 *  from PATH, so a resolved bin (settings override / CLAUDE_BIN) has to be
 *  injected through spawnClaudeCodeProcess. Falls back to the SDK's own
 *  `options.command` when nothing resolves. */
const spawnClaudeCodeProcess: NonNullable<NonNullable<Parameters<typeof query>[0]['options']>['spawnClaudeCodeProcess']> = ((options: {
  command: string
  args: string[]
  cwd?: string
  env: Record<string, string | undefined>
  signal: AbortSignal
}) => {
  const bin = resolveBin(CLAUDE_BIN) ?? options.command
  // spawn() types stdin/stdout as nullable; stdio defaults to 'pipe' so the
  // streams are always present, satisfying the SDK's SpawnedProcess.
  return spawn(bin, options.args, {
    cwd: options.cwd,
    env: options.env,
    signal: options.signal,
  }) as unknown as ReturnType<NonNullable<NonNullable<Parameters<typeof query>[0]['options']>['spawnClaudeCodeProcess']>>
})

/**
 * The desktop distribution intentionally does not package the Agent SDK's
 * ~236 MB native CLI. Supplying a path also prevents the SDK from requiring
 * that optional package before our custom spawn hook gets a chance to select
 * the configured/PATH binary.
 */
// Display text for modes the CLI lists by id only. The set of modes still
// comes from the CLI; an id missing here is shown as-is.
const CLAUDE_MODE_TEXT: Record<string, { label: MessageKey; description: MessageKey }> = {
  bypassPermissions: { label: 'harness.permission.claude.bypassPermissions', description: 'harness.permission.claude.bypassPermissionsHint' },
  acceptEdits: { label: 'harness.permission.claude.acceptEdits', description: 'harness.permission.claude.acceptEditsHint' },
  manual: { label: 'harness.permission.claude.manual', description: 'harness.permission.claude.manualHint' },
  dontAsk: { label: 'harness.permission.claude.dontAsk', description: 'harness.permission.claude.dontAskHint' },
  auto: { label: 'harness.permission.claude.auto', description: 'harness.permission.claude.autoHint' },
  plan: { label: 'harness.permission.claude.plan', description: 'harness.permission.claude.planHint' },
}

// Modes that can stop and ask before acting.
const CLAUDE_APPROVAL_MODES = new Set(['manual', 'acceptEdits', 'auto'])

/** Modes from `claude --help`. Full access stays the default so unattended
 *  runs never stop on a prompt. `default` is the id the CLI used before it
 *  renamed it to `manual`. */
export function claudePermissionModes(help: string): HarnessPermissionMode[] {
  return cliFlagChoices(help, '--permission-mode').map((value) => ({
    value,
    label: CLAUDE_MODE_TEXT[value] ? t(CLAUDE_MODE_TEXT[value].label) : value,
    ...(CLAUDE_MODE_TEXT[value] ? { description: t(CLAUDE_MODE_TEXT[value].description) } : {}),
    ...(value === 'bypassPermissions' ? { isDefault: true } : {}),
    ...(value === 'plan' ? { plan: true } : {}),
    ...(value === 'manual' ? { aliases: ['default'] } : {}),
    ...(CLAUDE_APPROVAL_MODES.has(value) ? { requiresApproval: true } : {}),
  }))
}

function externalClaudeOptions() {
  return {
    pathToClaudeCodeExecutable: resolveBin(CLAUDE_BIN) ?? 'claude',
    spawnClaudeCodeProcess,
  } as const
}

/** The native updater follows the user's `autoUpdatesChannel`, so the version
 *  worth advertising is the head of that channel, not npm's `latest` tag. */
async function fetchClaudeNativeLatest(): Promise<string | null> {
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
  let channel = 'latest'
  try {
    const settings = JSON.parse(await fs.readFile(path.join(configDir, 'settings.json'), 'utf8')) as { autoUpdatesChannel?: unknown }
    if (settings.autoUpdatesChannel === 'stable') channel = 'stable'
  } catch { /* no settings file: default channel */ }
  const response = await fetch(`https://downloads.claude.ai/claude-code-releases/${channel}`, { signal: AbortSignal.timeout(5_000) })
  if (!response.ok) throw new Error(t('errors.claudeCode.claudeCodeReleaseFeedAnswered', { status: response.status }))
  const version = (await response.text()).trim()
  return /^\d+\.\d+\.\d+$/.test(version) ? version : null
}

export class ClaudeCodeHarnessAdapter implements HarnessAdapter {
  readonly id = 'claude-code'
  readonly name = 'Claude Code'
  readonly usage = claudeUsageReader(() => this.getSessionsRoot())
  readonly capabilities: HarnessCapabilities = {
    mcpServers: true,
    disallowedTools: true,
    systemPromptAppend: true,
    permissionModes: true,
    effort: true,
    commands: true,
    skills: true,
    agencies: true,
    modelSelection: 'idle',
    customModels: true,
    skillInvocation: 'slash',
    inputDelivery: 'next-step',
    approvals: true,
    commandPolicy: 'enforced',
  }
  get configuration() {
    return {
      fields: [
        { id: 'configDir', label: t('harness.config.claudeConfigDir'), type: 'path' as const, env: 'CLAUDE_CONFIG_DIR', placeholder: '~/.claude', description: t('harness.config.claudeConfigDirHint') },
        { id: 'apiKey', label: t('harness.config.anthropicApiKey'), type: 'secret' as const, secret: true as const, env: 'ANTHROPIC_API_KEY', placeholder: 'sk-ant-…', description: t('harness.config.anthropicApiKeyHint') }, // i18n-ignore: key format
      ],
    }
  }
  get authentication() {
    return { login: { command: 'claude', args: ['auth', 'login'], label: t('harness.config.authenticate') } }
  }
  readonly maintenance: HarnessMaintenanceDescriptor = {
    binary: () => resolveBin(CLAUDE_BIN),
    npmPackage: '@anthropic-ai/claude-code',
    selfUpdate: {
      args: ['update'],
      // A plain file at ~/.local/bin/claude can be a wrapper the native
      // updater doesn't own; only the versioned store proves a native install.
      owns: (realPath) => /\/\.local\/share\/claude\/|\/claude\/versions\//i.test(realPath),
    },
    latestSelfVersion: () => fetchClaudeNativeLatest(),
  }

  private async resolvedAuth() {
    const key = await harnessSecrets.get(this.id, 'apiKey')
    if (key) return { type: 'api-key' as const, key }
    return resolveClaudeAuth()
  }

  private childEnv(auth: Awaited<ReturnType<typeof resolveClaudeAuth>>, extra?: Record<string, string>): Record<string, string | undefined> {
    const env: Record<string, string | undefined> = {
      ...process.env,
      CLAUDE_AGENT_SDK_CLIENT_APP: 'agent-keeper',
      ...(extra ?? {}),
    }
    if (auth.type === 'api-key' && auth.key) env['ANTHROPIC_API_KEY'] = auth.key
    return env
  }

  /** Model ids are free text until they hit this boundary — sanitize so an
   *  off-pattern value falls back to the SDK default rather than reaching argv. */
  private sanitizedModel(model?: string): string | undefined {
    if (!model) return undefined
    return sanitizeCustomModel(model) ?? undefined
  }

  async runPrompt(prompt: string, options: HarnessSessionOptions): Promise<string> {
    const auth = await this.resolvedAuth()
    const configuredEnv = await resolveHarnessEnvironment(this, options.env)
    const model = this.sanitizedModel(options.model)
    const q = query({
      prompt,
      options: {
        cwd: options.cwd,
        ...(model ? { model } : {}),
        ...(options.effort ? { effort: options.effort as 'low' | 'medium' | 'high' | 'xhigh' | 'max' } : {}),
        env: this.childEnv(auth, configuredEnv),
        permissionMode: 'bypassPermissions',
        abortController: options.abortController,
        ...(options.purpose === 'composer-prediction' ? { tools: [] } : {}),
        ...(options.disallowedTools?.length ? { disallowedTools: options.disallowedTools } : {}),
        ...externalClaudeOptions(),
      },
    })
    let out = ''
    try {
      for await (const msg of q) {
        const m = msg as { type?: string; subtype?: string; result?: string }
        if (m.type === 'result') {
          if (m.subtype === 'success') return m.result ?? out
          throw new Error(t('errors.claudeCode.promptFailed', { detail: m.subtype ?? 'error' }))
        }
      }
    } finally {
      try { (q as { close?: () => void }).close?.() } catch { /* ignore */ }
    }
    return out
  }

  async *runSession(prompt: string, options: HarnessSessionOptions): AsyncIterable<HarnessEvent> {
    const auth = await this.resolvedAuth()
    const configuredEnv = await resolveHarnessEnvironment(this, options.env)
    const childEnv: Record<string, string | undefined> = {
      ...process.env,
      CLAUDE_AGENT_SDK_CLIENT_APP: 'agent-keeper',
      ...configuredEnv,
    }
    if (auth.type === 'api-key' && auth.key) {
      childEnv['ANTHROPIC_API_KEY'] = auth.key
    }

    const model = this.sanitizedModel(options.model)
    // The SDK forwards an aborted `abortController` to node's child_process
    // abort listener, which emits an unhandled `error` on the claude subprocess
    // (surfaces as an Electron "uncaught exception" dialog on interrupt). Hand
    // the SDK a private controller we never trip; teardown goes through
    // q.interrupt()/q.close() below, which SIGTERM/SIGKILL the child cleanly.
    const sdkAbort = new AbortController()
    const sdkOptions: Parameters<typeof query>[0]['options'] = {
      cwd: options.cwd,
      ...(model ? { model } : {}),
      ...(options.effort ? { effort: options.effort as 'low' | 'medium' | 'high' | 'xhigh' | 'max' } : {}),
      ...(options.resume ? { resume: options.resume } : {}),
      abortController: sdkAbort,
      env: childEnv,
      // Ids come from the CLI's own --help and it validates them. Without one
      // (discovery failed) stay on full access rather than guess a mode.
      permissionMode: (options.permissionMode ?? 'bypassPermissions') as 'bypassPermissions',
      settingSources: (options.settingSources ?? ['user', 'project']) as ['user', 'project'],
      includePartialMessages: options.includePartialMessages ?? true,
      forwardSubagentText: true,
      ...externalClaudeOptions(),
    }

    if (options.systemPrompt || options.preset) {
      sdkOptions!.systemPrompt = {
        type: 'preset',
        preset: (options.preset ?? 'claude_code') as 'claude_code',
        ...(options.systemPrompt ? { append: options.systemPrompt } : {}),
      }
    }

    const subagents = new SubagentTracker()
    const routeApprovals = !!options.approvals && claudeModeAsks(options.permissionMode)
    const disallowed = [
      ...(options.disallowedTools ?? []),
      ...claudeDenyRules(options.forbiddenCommands),
      ...(routeApprovals ? [APPROVAL_TOOL_NAME] : []),
    ]
    if (disallowed.length) {
      sdkOptions!.disallowedTools = disallowed
    }

    const mcpServers: Record<string, unknown> = { ...(options.mcpServers ?? {}) }
    if (routeApprovals) {
      mcpServers[APPROVAL_SERVER] = createClaudeApprovalServer(options.approvals!, options.cwd, subagents)
      sdkOptions!.permissionPromptToolName = APPROVAL_TOOL_NAME
      // The CLI caps each MCP call; a person may take longer than its default
      // to answer, and the broker already expires requests on its own clock.
      childEnv['MCP_TOOL_TIMEOUT'] ??= String(DEFAULT_APPROVAL_TIMEOUT_MS + 5 * 60_000)
    }
    if (Object.keys(mcpServers).length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      sdkOptions!.mcpServers = mcpServers as any
    }

    const promptInput: string | AsyncIterable<unknown> = options.messageQueue ?? prompt

    const q = query({ prompt: promptInput as string, options: sdkOptions })

    if (options.inputControl) {
      // Not in the SDK's d.ts yet, but present on Query since the
      // cancel_async_message control request shipped.
      const cancellable = q as unknown as { cancelAsyncMessage?: (uuid: string) => Promise<boolean> }
      options.inputControl.cancelQueued = async (uuid) => {
        if (!cancellable.cancelAsyncMessage) {
          throw new Error(t('errors.claudeCode.thisClaudeAgentSdkVersionCannot'))
        }
        return cancellable.cancelAsyncMessage(uuid)
      }
    }

    if (options.abortController) {
      options.abortController.signal.addEventListener('abort', () => {
        // interrupt() is async — a plain try/catch doesn't catch its rejection
        // (e.g. "Operation aborted" when the connection is already tearing
        // down), which otherwise surfaces as an unhandled rejection.
        try { void q.interrupt?.()?.catch(() => { /* ignore */ }) } catch { /* ignore */ }
        try { (q as { close?: () => void }).close?.() } catch { /* ignore */ }
      }, { once: true })
    }

    for await (const msg of q) {
      if (routeApprovals) subagents.observe(msg)
      yield msg as unknown as HarnessEvent
    }
  }

  /** Reads plan limits through a query that never sends a message: the
   *  prompt stream stays open without yielding, so only the control request
   *  reaches the CLI and no tokens are spent. */
  async readLimits(): Promise<HarnessLimitSnapshot> {
    const auth = await this.resolvedAuth()
    if (auth.type === 'api-key' && auth.key) {
      return { available: false, reason: t('harness.limits.apiKeyLogin'), windows: [], capturedAt: Date.now() }
    }
    const configuredEnv = await resolveHarnessEnvironment(this)
    const abortController = new AbortController()
    const idle = (async function* () {
      await new Promise<void>((resolve) => abortController.signal.addEventListener('abort', () => resolve(), { once: true }))
    })() as AsyncIterable<never>
    const q = query({
      prompt: idle,
      options: {
        abortController,
        env: { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'agent-keeper', ...configuredEnv },
        permissionMode: 'bypassPermissions',
        ...externalClaudeOptions(),
      },
    })
    try {
      const usage = await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET()
      return claudeLimitsFromUsage(usage)
    } finally {
      try { (q as { close?: () => void }).close?.() } catch { /* ignore */ }
      abortController.abort()
    }
  }

  async getSupportedModels(): Promise<HarnessModelInfo[]> {
    const auth = await this.resolvedAuth()
    const configuredEnv = await resolveHarnessEnvironment(this)
    const childEnv: Record<string, string | undefined> = {
      ...process.env,
      CLAUDE_AGENT_SDK_CLIENT_APP: 'agent-keeper',
      ...configuredEnv,
    }
    if (auth.type === 'api-key' && auth.key) {
      childEnv['ANTHROPIC_API_KEY'] = auth.key
    }

    const abortController = new AbortController()
    const q = query({
      prompt: 'noop',
      options: {
        abortController,
        env: childEnv,
        permissionMode: 'bypassPermissions',
        ...externalClaudeOptions(),
      },
    })
    try {
      const models = await q.supportedModels()
      return models.map((m) => ({
        value: m.value,
        label: m.displayName,
        description: m.description,
        provider: 'Anthropic',
        resolvedModel: m.resolvedModel,
        supportsEffort: m.supportsEffort,
        effortLevels: m.supportedEffortLevels,
        supportsFastMode: m.supportsFastMode,
        supportsAutoMode: m.supportsAutoMode,
        isDefault: m.value === 'default',
      }))
    } finally {
      try { await q.interrupt?.() } catch { /* ignore */ }
      try { (q as { close?: () => void }).close?.() } catch { /* ignore */ }
      abortController.abort()
    }
  }

  getSessionsRoot(): string {
    return path.join(os.homedir(), '.claude', 'projects')
  }

  getCommandLocations(scope: 'project' | 'global', projectPath?: string) {
    const root = scope === 'project'
      ? path.join(projectPath!, '.claude')
      : resolveHarnessPath(this, 'configDir', path.join(os.homedir(), '.claude'))
    return [{ path: path.join(root, 'commands'), kind: 'native' as const, representation: 'markdown' as const }]
  }

  getSkillLocations(scope: 'project' | 'global', projectPath?: string) {
    if (scope === 'project') {
      return [{ path: path.join(projectPath!, '.claude', 'skills'), kind: 'native' as const }]
    }
    const configRoot = resolveHarnessPath(this, 'configDir', path.join(os.homedir(), '.claude'))
    return [{ path: path.join(configRoot, 'skills'), kind: 'native' as const }]
  }

  getPluginsDir(): string {
    return path.join(os.homedir(), '.claude', 'plugins')
  }

  getSettingsPath(): string {
    return path.join(os.homedir(), '.claude', 'settings.json')
  }

  async listPluginInvocables(): Promise<HarnessPluginInvocable[]> {
    let installed: { plugins?: Record<string, Array<{ installPath?: string }>> }
    try {
      installed = JSON.parse(await fs.readFile(path.join(this.getPluginsDir(), 'installed_plugins.json'), 'utf8'))
    } catch { return [] }
    let enabled: Record<string, unknown> | undefined
    try {
      const settings = JSON.parse(await fs.readFile(this.getSettingsPath(), 'utf8')) as { enabledPlugins?: Record<string, unknown> }
      enabled = settings.enabledPlugins
    } catch { /* no settings: treat every installed plugin as enabled */ }
    const result: HarnessPluginInvocable[] = []
    for (const [key, installs] of Object.entries(installed.plugins ?? {})) {
      // Installed-but-disabled plugins stay on disk; Claude only loads enabled ones.
      if (enabled && enabled[key] !== true) continue
      const pluginName = key.split('@')[0]!
      const installPath = installs.find((install) => install.installPath)?.installPath
      if (!installPath) continue
      result.push(...await readPluginSkills(pluginName, path.join(installPath, 'skills')))
      result.push(...await readPluginCommands(pluginName, path.join(installPath, 'commands')))
    }
    return result.sort((a, b) => a.name.localeCompare(b.name))
  }

  async getPermissionModes(): Promise<HarnessPermissionMode[]> {
    return claudePermissionModes(await this.runCLI(['--help'], { timeout: 10_000 }))
  }

  async runCLI(args: string[], options?: HarnessCLIOptions): Promise<string> {
    const bin = resolveBin(CLAUDE_BIN)
    if (!bin) {
      throw new Error(t('harness.auth.claudeBinaryNotFound'))
    }
    const configuredEnv = await resolveHarnessEnvironment(this, options?.env)
    const { stdout } = await execFileAsync(bin, args, {
      cwd: options?.cwd,
      env: { ...process.env, ...configuredEnv },
      timeout: options?.timeout,
    })
    return stdout
  }

  async resolveAuth(): Promise<HarnessAuth> {
    const result = await this.resolvedAuth()
    if (result.type === 'api-key') {
      return { type: 'api-key', key: result.key }
    }
    return { type: 'cli' }
  }

  async probeAuthDetail(): Promise<HarnessAuthDetail> {
    if (await harnessSecrets.has(this.id, 'apiKey')) {
      return { type: 'api-key', status: 'authenticated', detail: t('harness.auth.anthropicKeyStored') }
    }
    try {
      await this.runCLI(['auth', 'status'], { timeout: 5_000 })
      return { type: 'cli', status: 'authenticated', detail: t('harness.auth.claudeLoginConfigured') }
    } catch {
      return { type: 'cli', status: 'unauthenticated', detail: t('harness.auth.claudeNotAuthenticated') }
    }
  }

  async probeAvailability(): Promise<HarnessAvailability> {
    const bin = resolveBin(CLAUDE_BIN)
    if (!bin) {
      return {
        available: false,
        reason: t('harness.auth.claudeNotOnPath'),
      }
    }
    try {
      await execFileAsync(bin, ['--version'])
      return { available: true }
    } catch (error) {
      if (isMissingBinary(error)) {
        return {
          available: false,
          reason: t('harness.auth.claudeNotOnPath'),
        }
      }
      return {
        available: false,
        reason: t('harness.auth.versionFailed', { command: 'claude --version', detail: error instanceof Error ? error.message : String(error) }),
      }
    }
  }

  encodeCwd(cwd: string): string {
    return cwd.replaceAll('\\', '-').replaceAll('/', '-').replaceAll(':', '-')
  }
}

async function readPluginSkills(pluginName: string, root: string): Promise<HarnessPluginInvocable[]> {
  let ids: string[]
  try { ids = await fs.readdir(root) } catch { return [] }
  const result: HarnessPluginInvocable[] = []
  for (const id of ids) {
    const file = path.join(root, id, 'SKILL.md')
    try {
      const parsed = parseSkillFrontmatter(await fs.readFile(file, 'utf8'))
      if (!parsed.userInvocable) continue
      result.push({
        kind: 'skill', name: `${pluginName}:${parsed.name || id}`, pluginName,
        description: parsed.description, path: file, body: parsed.body,
        ...(parsed.argumentHint ? { argumentHint: parsed.argumentHint } : {}),
      })
    } catch { /* not a skill directory */ }
  }
  return result
}

async function readPluginCommands(pluginName: string, root: string): Promise<HarnessPluginInvocable[]> {
  let files: string[]
  try { files = await fs.readdir(root) } catch { return [] }
  const result: HarnessPluginInvocable[] = []
  for (const file of files.filter((f) => f.endsWith('.md'))) {
    const full = path.join(root, file)
    try {
      const parsed = parseSkillFrontmatter(await fs.readFile(full, 'utf8'))
      result.push({
        kind: 'command', name: `${pluginName}:${file.slice(0, -3)}`, pluginName,
        description: parsed.description || parsed.body.match(/^#\s+(.+)$/m)?.[1]?.trim() || '',
        path: full, body: parsed.body,
        ...(parsed.argumentHint ? { argumentHint: parsed.argumentHint } : {}),
      })
    } catch { /* unreadable command file */ }
  }
  return result
}
