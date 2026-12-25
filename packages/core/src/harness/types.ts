export interface HarnessAuth {
  type: string
  key?: string
  env?: Record<string, string>
}

/** Free-text model ids reach the harness boundary from many places (user-typed
 *  custom models, role files, agency plans, CLI socket, iOS). Sanitize before
 *  any spawn/argv construction: allow only safe characters and cap the length
 *  so a hostile or malformed value can't smuggle shell metacharacters into a
 *  subprocess. Returns null when off-pattern; callers fall back to the harness
 *  default instead of forwarding it. */
export function sanitizeCustomModel(model: string): string | null {
  if (model.length > 200) return null
  if (!/^[A-Za-z0-9][A-Za-z0-9._/:@-]*$/.test(model)) return null
  return model
}

/** Diagnostic result of whether a harness can run right now, with a reason the
 *  UI can show verbatim instead of a bare "unavailable". */
export interface HarnessAvailability {
  available: boolean
  /** Human-readable reason when not available (missing binary, --version
   *  failure, …). Absent when available. */
  reason?: string
}

/** Per-harness auth status for the diagnostics surface. `ready` means a usable
 *  credential is present; `detail` explains what's configured. */
export interface HarnessAuthDetail {
  type: string
  status: 'authenticated' | 'unauthenticated' | 'expired' | 'unknown' | 'not-required'
  /** Authenticated provider ids (e.g. opencode's auth store) — empty otherwise. */
  providers?: string[]
  detail?: string
}

export type HarnessConfigurationField = {
  id: string
  label: string
  description?: string
  required?: boolean
  advanced?: boolean
  placeholder?: string
  /** Simple adapters can map a field directly into their child environment. */
  env?: string
} & (
  | { type: 'text' | 'path' | 'url'; secret?: false }
  | { type: 'secret'; secret: true }
  | { type: 'boolean'; defaultValue?: boolean }
  | { type: 'select'; choices: Array<{ value: string; label: string }> }
)

export interface HarnessConfigurationDescriptor {
  fields: HarnessConfigurationField[]
}

export interface HarnessAuthenticationDescriptor {
  login?: { command: string; args: string[]; label?: string }
}

/** What the app needs to keep a harness's CLI current. Package-manager installs
 *  (npm, pnpm, bun, Homebrew) are recognized from the binary's real path; the
 *  descriptor covers what only the adapter knows. */
export interface HarnessMaintenanceDescriptor {
  /** The binary the adapter would spawn right now, or null when none resolves. */
  binary(): string | null
  /** npm package that ships this CLI — enables npm-family install detection
   *  and registry version lookups. */
  npmPackage?: string
  /** The CLI's own updater, for installs it manages (native installers). */
  selfUpdate?: {
    args: string[]
    /** True when the binary's real path belongs to an install the updater can see. */
    owns(realPath: string): boolean
    env?(realPath: string): Record<string, string>
  }
  /** Version the self-updater would install; null when it can't be learned.
   *  Absent falls back to the npm registry. */
  latestSelfVersion?(): Promise<string | null>
}

export interface HarnessCLIOptions {
  cwd?: string
  env?: Record<string, string>
  timeout?: number
}

export type SessionControlValue = string | boolean
export type SessionControlCategory = 'effort' | 'permission' | 'mode' | 'context' | 'speed' | 'advanced'
export type SessionControlMutability = 'draft' | 'idle' | 'turn'

export interface SessionControlChoice {
  value: string
  label: string
  description?: string
  isDefault?: boolean
}

export type SessionControlDescriptor = {
  id: string
  category: SessionControlCategory | (string & {})
  label: string
  description?: string
  mutable: SessionControlMutability
} & (
  | { type: 'select'; choices: SessionControlChoice[]; defaultValue?: string }
  | { type: 'boolean'; defaultValue?: boolean }
)

/** A permission mode the harness itself offers (CLI flag choices, ACP session
 *  modes, …). The list is the harness's; AgentKeeper never adds to it. */
export interface HarnessPermissionMode extends SessionControlChoice {
  /** Read-only planning mode: offered as Build/Plan, not as a permission policy. */
  plan?: boolean
  /** Ids AgentKeeper persisted before the harness renamed this mode. */
  aliases?: string[]
  /** Stops for approval prompts someone must answer. */
  requiresApproval?: boolean
}

export interface SessionControlSelection {
  id: string
  value: SessionControlValue
}

export interface HarnessSessionOptions {
  model?: string
  cwd: string
  systemPrompt?: string
  preset?: string
  env?: Record<string, string>
  mcpServers?: Record<string, unknown>
  permissionMode?: string
  effort?: string
  /** Generic adapter-owned selections. Adapters reject unknown ids/values. */
  controlSelections?: SessionControlSelection[]
  resume?: string
  abortController?: AbortController
  /** Tools removed from the model's context entirely. The SDK's `allowedTools`
   *  is only a permission-prompt bypass list — inert under bypassPermissions —
   *  so a real restriction must go through `disallowedTools`. */
  disallowedTools?: string[]
  includePartialMessages?: boolean
  settingSources?: string[]
  /** Identifies bounded side work so adapters can choose safer lifecycle and
   *  sandbox defaults without changing ordinary interactive sessions. */
  purpose?: 'composer-prediction'
  /** Each message may carry a `uuid`; adapters that track queued input per
   *  message (Claude's command queue) report delivery and cancellation by it. */
  messageQueue?: AsyncIterable<{ type: 'user'; message: { role: 'user'; content: unknown }; uuid?: string }>
  /** Filled in by adapters whose harness holds pushed input in its own queue
   *  (`inputDelivery: 'next-step'`). Once the SDK has taken a message off
   *  `messageQueue`, withdrawing it has to go through the harness. */
  inputControl?: HarnessInputControl
  /** Present when the selected permission mode can stop and ask. Adapters
   *  without `capabilities.approvals` ignore it. */
  approvals?: HarnessApprovalChannel
  /** Command prefixes (argv tokens) the harness must refuse even in modes
   *  that never ask. Adapters with `capabilities.commandPolicy: 'enforced'`
   *  compile them to native deny rules. */
  forbiddenCommands?: string[][]
}

export interface HarnessInputControl {
  /** Resolves true when the message was still queued and is now dropped,
   *  false when the harness already consumed it. */
  cancelQueued?: (uuid: string) => Promise<boolean>
}

/** Harness-defined effort identifier (`high`, `ultra`, an OpenCode variant, …).
 *  Deliberately open: each harness reports its own set per model, and a fixed
 *  union silently drops levels the harness adds. */
export type HarnessEffortLevel = string

/** Normalized model descriptor every harness adapter reports. The harness is the
 *  only authority for which models exist — never cross-referenced against an
 *  external DB, which would surface models the harness silently remaps. */
export interface HarnessModelInfo {
  value: string
  label: string
  description?: string
  /** Provider that serves the model (`anthropic`, `openai`, …). Lets the UI
   *  badge and group models by provider instead of parsing it out of `value`. */
  provider?: string
  /** Concrete model an alias/`default` resolves to, e.g. `claude-opus-4-8`. */
  resolvedModel?: string
  /** Provider-reported maximum input/context tokens. Omitted when unknown. */
  contextWindow?: number
  /** True for a configured off-catalog identifier accepted by the harness. */
  isCustom?: boolean
  supportsEffort?: boolean
  effortLevels?: HarnessEffortLevel[]
  /** Effort the harness applies when none is chosen. */
  defaultEffort?: HarnessEffortLevel
  supportsFastMode?: boolean
  supportsAutoMode?: boolean
  isDefault?: boolean
  /** Model-specific traits (effort, context, speed, and future controls). */
  controls?: SessionControlDescriptor[]
}

/** What a harness can actually honor. Callers branch on these instead of on the
 *  harness id, so adding a harness is filling a struct — never editing call
 *  sites. Each field maps to a place a caller would otherwise assume Claude Code
 *  semantics (in-process MCP, tool removal, permission modes, …). */
export interface HarnessCapabilities {
  /** Can receive MCP servers — the builtin `agentkeeper` server (send_message,
   *  plan tools) is injected this way. Agencies + planner depend on it. */
  mcpServers: boolean
  /** Honors `disallowedTools` (removes a tool from the model's context). This is
   *  how agencies deny the `Agent` tool; without it, coordination breaks. */
  disallowedTools: boolean
  systemPromptAppend: boolean
  permissionModes: boolean
  effort: boolean
  /** Has a real commands dir / management surface (not a stubbed empty path). */
  commands: boolean
  skills: boolean
  /** Can run a multi-role agency. Requires `mcpServers && disallowedTools`;
   *  declared explicitly so the check is one field, not a derived expression. */
  agencies: boolean
  /** Point in the session lifecycle at which the adapter can change models. */
  modelSelection: 'draft-only' | 'idle' | 'turn'
  /** Whether sanitized off-catalog model identifiers can reach the harness. */
  customModels: boolean
  /** How a prompt invokes a skill natively. `slash`: a leading `/name args`
   *  (Claude Code expands it only when it opens the last text block). `sigil`:
   *  a `$name` token anywhere in the text (Codex). `none`: no native syntax —
   *  AgentKeeper points the model at the skill file instead. */
  skillInvocation: 'slash' | 'sigil' | 'none'
  /** When input pushed during a run reaches the model. `next-step`: the
   *  harness injects it into the running turn after the current tool step
   *  (Claude Code). `next-turn`: it waits for the turn to finish and runs as
   *  its own turn. Absent means `next-turn`. */
  inputDelivery?: 'next-step' | 'next-turn'
  /** Routes the harness's own approval prompts to `HarnessSessionOptions.approvals`.
   *  Absent means modes with `requiresApproval` must not be offered: the
   *  harness would either block on a prompt nobody sees or skip it. */
  approvals?: boolean
  /** How forbidden command rules hold. `enforced`: in every mode, through
   *  native deny rules. `when-asked`: only when the harness asks before
   *  running a command. Absent: not enforced. */
  commandPolicy?: 'enforced' | 'when-asked'
}

export type HarnessApprovalKind = 'command' | 'file-edit' | 'plan' | 'tool' | 'network' | 'other'

export interface HarnessApprovalOption {
  id: string
  label: string
  decision: 'allow' | 'deny'
  /** How long an allow holds. `session` grants are remembered by AgentKeeper
   *  for the rest of the session; `always` is only offered when the harness
   *  can persist the rule itself. */
  scope: 'once' | 'session' | 'always'
}

export interface HarnessApprovalRequest {
  /** Harness-scoped id, unique within the session (e.g. Claude's tool_use_id). */
  id: string
  kind: HarnessApprovalKind
  title: string
  toolName?: string
  command?: string
  cwd?: string
  /** Unified diff for file edits, when the adapter can build one. */
  diff?: string
  filePath?: string
  /** Absolute paths of every file a `file-edit` would touch. Left out when the
   *  adapter cannot name them all, which stops limited devices approving it. */
  filePaths?: string[]
  /** Markdown for `plan` approvals. */
  plan?: string
  input?: Record<string, unknown>
  /** Set when a subagent inside the session asked, not the session's own agent. */
  subagent?: { id?: string; label: string }
  options: HarnessApprovalOption[]
}

export interface HarnessApprovalDecision {
  optionId: string
  /** Shown to the model on deny. */
  message?: string
  updatedInput?: Record<string, unknown>
}

/** Adapter-facing approval channel. Lives on session options as a plain
 *  object the adapter calls; it is never handed to an SDK. */
export interface HarnessApprovalChannel {
  request(request: HarnessApprovalRequest, signal?: AbortSignal): Promise<HarnessApprovalDecision>
}

export interface HarnessSkillLocation {
  /** Directory containing one subdirectory per skill. */
  path: string
  /** Native locations are suitable compatibility-link targets. Compatible
   *  locations are read by the harness but owned by another convention. */
  kind: 'native' | 'compatible'
  /** True when this location is AgentKeeper's shared `.agents/skills` store. */
  canonical?: boolean
}

export interface HarnessCommandLocation {
  /** Directory containing one Markdown file per command. */
  path: string
  /** Native is the harness's own command root; compatible is an additional
   * verified root it also discovers. */
  kind: 'native' | 'compatible'
  /** True only for AgentKeeper's authoritative `.agents/commands` store. */
  canonical?: boolean
  representation: 'markdown' | 'generated'
}

/** A skill or command contributed by a harness plugin rather than a project or
 *  user directory. Read-only; the harness expands it natively. */
export interface HarnessPluginInvocable {
  kind: 'skill' | 'command'
  /** The name typed after the trigger, already namespaced (`plugin:name`). */
  name: string
  pluginName: string
  description: string
  argumentHint?: string
  /** SKILL.md or command file. */
  path: string
  body: string
}

export type HarnessEvent =
  | { type: 'user'; message: { role: 'user'; content: unknown }; uuid?: string; session_id?: string }
  | { type: 'assistant'; message: { role: 'assistant'; content: unknown; model?: string }; uuid?: string; session_id?: string }
  | { type: 'system'; subtype: string; [key: string]: unknown }
  | { type: 'result'; subtype: string; [key: string]: unknown }
  | { type: 'stream_event'; [key: string]: unknown }

/** One billed model call recovered from a harness transcript. Token channels
 *  are disjoint: `uncachedInput` excludes cache reads and writes, so the sum
 *  of channels is the processed total. */
export interface HarnessUsageRecord {
  model: string
  sessionId: string
  timestampMs: number
  cwd: string | null
  uncachedInput: number
  cacheRead: number
  cacheWrite5m: number
  cacheWrite1h: number
  output: number
  reasoning: number
  reportedCostUsd: number | null
  /** Identifies the call across files (resumed/forked transcripts copy
   *  history) and across streamed partial lines of the same call. */
  dedupeKey: string | null
}

export interface HarnessUsageReader {
  /** Directories walked recursively for `*.jsonl` transcripts. */
  roots(): string[]
  /** Cheap substring prefilter; lines containing none are skipped unparsed. */
  readonly markers: readonly string[]
  /** Narrows which `*.jsonl` files under the roots are transcripts. */
  includeFile?(file: string): boolean
  /** Starting parser state for a file read from its beginning, for context
   *  the harness encodes in the path rather than the lines (e.g. the cwd). */
  initState?(file: string): Record<string, unknown>
  /** `state` is persisted per file across incremental scans, so context from
   *  early lines (session id, cwd, model) survives reading only appended bytes. */
  parseLine(line: string, state: Record<string, unknown>): HarnessUsageRecord[]
}

export interface HarnessLimitWindow {
  /** Stable per harness, e.g. `five_hour`, `seven_day_opus`, `primary`. */
  id: string
  label: string
  /** Model or product a weekly window is limited to, e.g. `Opus`. */
  scope?: string
  /** 0–100; may exceed 100 when a plan allows overage. */
  usedPercent: number
  /** Rolling window length; null for non-rolling allowances such as monthly credits. */
  windowMinutes: number | null
  /** Epoch ms. */
  resetsAt: number | null
}

export interface HarnessLimitSnapshot {
  /** False when the account has no plan limits (API key, Bedrock/Vertex) or they can't be read. */
  available: boolean
  /** Why limits are unavailable, phrased for the user. */
  reason?: string
  plan?: string | null
  windows: HarnessLimitWindow[]
  /** Epoch ms when the harness reported these values. */
  capturedAt: number
}

export interface HarnessAdapter {
  readonly id: string
  readonly name: string
  /** Current plan rate-limit utilization. Absent when the harness exposes none. */
  readLimits?(): Promise<HarnessLimitSnapshot>
  /** Reads token usage from this harness's on-disk transcripts, including
   *  sessions run outside AgentKeeper. Absent when the harness keeps none. */
  readonly usage?: HarnessUsageReader
  /** Static baseline of what this harness honors — synchronous so the UI can
   *  paint immediately. `probeCapabilities` may refine it at runtime. */
  readonly capabilities: HarnessCapabilities
  readonly configuration?: HarnessConfigurationDescriptor
  readonly authentication?: HarnessAuthenticationDescriptor
  readonly maintenance?: HarnessMaintenanceDescriptor
  /** Called after the binary was replaced, so long-lived child processes can
   *  restart onto the new version. Per-turn spawners need nothing. */
  onBinaryUpdated?(): void

  /** Optional runtime refinement of {@link capabilities}. This is the
   *  CLI-wrapping seam: a harness that shells out to a binary parses its
   *  `--help` (see `probeHelpText`) and returns only the fields it can confirm,
   *  overriding the baseline. SDK-backed harnesses omit this — their
   *  capabilities are known from the SDK's types and never drift. */
  probeCapabilities?(): Promise<Partial<HarnessCapabilities>>
  /** Permission modes this harness honors. Absent or empty means it takes no
   *  permission setting, and the session controls for it are hidden. */
  getPermissionModes?(): Promise<HarnessPermissionMode[]>

  runSession(prompt: string, options: HarnessSessionOptions): AsyncIterable<HarnessEvent>
  /** One-shot prompt → text. Harness-agnostic replacement for callers that used
   *  to hardcode `runCLI(['-p', …])` (a Claude-only flag). Used for side tasks:
   *  commit-message suggestion, title generation, role/command scaffolding. */
  runPrompt(prompt: string, options: HarnessSessionOptions): Promise<string>
  /** Authoritative list of models this harness can run right now. Account/plan
   *  dependent; may spin up a subprocess, so callers should cache. */
  getSupportedModels(): Promise<HarnessModelInfo[]>
  getSessionsRoot(): string
  /** Every verified command root this harness discovers, native-first. */
  getCommandLocations(scope: 'project' | 'global', projectPath?: string): HarnessCommandLocation[]
  /** Every skill root this harness discovers, in native-first order. */
  getSkillLocations(scope: 'project' | 'global', projectPath?: string): HarnessSkillLocation[]
  getPluginsDir(): string
  /** Skills and commands from installed harness plugins. */
  listPluginInvocables?(): Promise<HarnessPluginInvocable[]>
  getSettingsPath(): string
  runCLI(args: string[], options?: HarnessCLIOptions): Promise<string>
  resolveAuth(): Promise<HarnessAuth>
  probeAvailability(): Promise<HarnessAvailability>
  /** Optional human-readable auth status for the diagnostics surface. Harnesses
   *  that only distinguish api-key vs cli (claude-code) can omit it — callers
   *  fall back to {@link resolveAuth}. */
  probeAuthDetail?(): Promise<HarnessAuthDetail>
  encodeCwd(cwd: string): string
  /** Release any long-lived resources (e.g. a spawned server) at app shutdown.
   *  Optional — harnesses that hold nothing omit it. */
  dispose?(): void | Promise<void>
}

export class HarnessRegistry {
  private adapters = new Map<string, HarnessAdapter>()
  private defaultId: string | null = null

  register(adapter: HarnessAdapter, asDefault = false): void {
    this.adapters.set(adapter.id, adapter)
    if (asDefault || this.defaultId === null) {
      this.defaultId = adapter.id
    }
  }

  get(id: string): HarnessAdapter | undefined {
    return this.adapters.get(id)
  }

  getDefault(): HarnessAdapter {
    if (!this.defaultId) throw new Error('No harness registered')
    const adapter = this.adapters.get(this.defaultId)
    if (!adapter) throw new Error(`Default harness '${this.defaultId}' not found`)
    return adapter
  }

  setDefault(id: string): void {
    if (!this.adapters.has(id)) throw new Error(`Harness '${id}' not registered`)
    this.defaultId = id
  }

  list(): HarnessAdapter[] {
    return Array.from(this.adapters.values())
  }
}
