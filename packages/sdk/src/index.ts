import type { PluginLocale } from './l10n.js'

// ────────────────────────────────────────────────────────────────────────────
// Domain primitives
// ────────────────────────────────────────────────────────────────────────────

export type WorkItemStatus =
  | 'backlog'
  | 'open'
  | 'in_progress'
  | 'in_review'
  | 'done'
  | 'closed'

export interface WorkItemLink {
  type: 'pr' | 'branch' | 'session' | 'related'
  url: string
  label?: string
}

export interface WorkItem {
  id: string
  source: string
  externalRef: string
  title: string
  body: string
  status: WorkItemStatus
  statusLabel?: string
  statusCategory?: StatusCategory
  assignee?: string
  reporter?: string
  priority?: string
  storyPoints?: number
  issueType?: string
  parentRef?: string
  customFields?: Record<string, string>
  links: WorkItemLink[]
}

/** Persistable address plus an offline display snapshot for a provider-owned work item. */
export interface WorkItemReference {
  sourceId: string
  itemId: string
  externalRef: string
  title?: string
}

export interface WorkItemCreateParams {
  summary: string
  description?: string
  issueType?: string
  priority?: string
  parentRef?: string
}

export interface Role {
  id: string
  name: string
  description: string
  model?: string
  systemPrompt: string
}

export interface Agency {
  id: string
  name: string
  entryPoints: string[]
  roles: string[]
  flows: Array<[string, string]>
}

export type JobStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'

export interface Job {
  id: string
  roleId: string
  worktreePath: string
  sessionId: string
  workItemId?: string
  status: JobStatus
  startedAt: number
  completedAt?: number
}

// ────────────────────────────────────────────────────────────────────────────
// Plugin contract
// ────────────────────────────────────────────────────────────────────────────

export interface Plugin<TSettings = unknown> {
  activate(ctx: PluginContext<TSettings>): void | Promise<void>
  deactivate?(): void | Promise<void>
  onInstall?(ctx: PluginContext<TSettings>): Promise<void>
  onUpdate?(ctx: PluginContext<TSettings>, previousVersion: string): Promise<void>
  onUninstall?(ctx: PluginContext<TSettings>): Promise<void>
}

export interface PluginContext<TSettings = unknown> {
  config: TSettings
  logger: Logger
  storage: ScopedKVStore
  secrets: SecretsApi
  environment: EnvironmentApi
  events: EventBus
  workItems: WorkItemRegistry
  ui: UIContributions
  commands: CommandRegistry
  background: BackgroundWork
  projects: ProjectRegistry
  process: NativeProcessApi
  fetch(url: string | URL, init?: RequestInit): Promise<Response>
  /**
   * Where this copy of the backend runs: the desktop app, or the runtime it is
   * connected to. A plugin placed in both has one backend, with its own storage
   * and secrets, in each.
   */
  readonly placement: 'client' | 'runtime'
  /** The host's current language. Read it when building text; it changes at runtime. */
  readonly locale: PluginLocale
  /** Returns an unsubscribe function. */
  onLocaleChanged(listener: (locale: PluginLocale) => void): () => void
}

export interface NativeProcessResult {
  stdout: string
  stderr: string
}

export interface NativeProcessExecOptions {
  cwd?: string
  env?: Record<string, string>
  timeoutMs?: number
}

export interface NativeProcessApi {
  /** Execute a host-approved CLI without granting the plugin direct process access. */
  execFile(file: string, args?: string[], options?: NativeProcessExecOptions): Promise<NativeProcessResult>
}

export interface EnvironmentApi {
  /** Read a host environment variable explicitly declared by the plugin manifest. */
  get(name: string): Promise<string | undefined>
}

export interface ProjectRemote {
  name: string
  url: string
  provider?: string
  repository?: string
}

export interface ProjectDescriptor {
  path: string
  name: string
  remotes: ProjectRemote[]
}

export interface ProjectRegistry {
  list(): Promise<ProjectDescriptor[]>
}

export interface Logger {
  debug(msg: string, meta?: unknown): void
  info(msg: string, meta?: unknown): void
  warn(msg: string, meta?: unknown): void
  error(msg: string, meta?: unknown): void
}

export interface ScopedKVStore {
  get<T = unknown>(key: string): Promise<T | undefined>
  set<T = unknown>(key: string, value: T): Promise<void>
  delete(key: string): Promise<void>
  list(prefix?: string): Promise<string[]>
}

export interface SecretsApi {
  /** Read only from this plugin's OS credential-store namespace. */
  get(key: string): Promise<string | undefined>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}

export interface PullRequestSummary {
  number: number
  title: string
  url: string
  headBranch: string
  baseBranch: string
  headSha: string
  repo: string
}

export interface PullRequestFeedback extends PullRequestSummary {
  state?: 'open' | 'closed' | 'merged'
  checks: Array<{ id: string; name: string; state: 'pass' | 'fail' | 'pending' | 'skip'; url?: string }>
  threads: Array<{
    id: string
    path: string
    line: number | null
    resolved: boolean
    outdated: boolean
    comments: Array<{ author: string; body: string }>
  }>
}

type PullRequestTarget = Pick<PullRequestSummary, 'repo' | 'number'>
type PullRequestHead = PullRequestTarget & { headSha: string }

export interface PullRequestCreateInput {
  repo: string
  /** The repository that has `headBranch`, when it is not `repo`, such as a fork. */
  headRepo?: string
  headBranch: string
  baseBranch: string
  title: string
  body: string
  draft: boolean
}

/** Expose each method as a command named <pluginId>.pullRequestProvider.<method>. */
export interface PullRequestProvider {
  list(input: { repo: string }): Promise<PullRequestSummary[]>
  get(input: PullRequestTarget): Promise<PullRequestFeedback>
  logs(input: PullRequestHead & { checkId: string }): Promise<string>
  reply(input: PullRequestHead & { threadId: string; body: string }): Promise<void>
  resolve(input: PullRequestHead & { threadId: string }): Promise<void>
  requestReview(input: PullRequestHead & { reviewers: string[] }): Promise<void>
  /** Opens a pull request for a branch that is already pushed. Providers without it cannot create pull requests. */
  create?(input: PullRequestCreateInput): Promise<PullRequestSummary>
}

export type PullRequestEventPayload = Omit<PullRequestSummary, 'title' | 'url'> & {
  /** Which review `reviewReceived` and `changesRequested` are about. Hosts use it to handle each review once. */
  reviewId?: string
}

export type EventMap = {
  'pullRequest.merged': PullRequestEventPayload
  'pullRequest.opened': PullRequestEventPayload
  'pullRequest.closed': PullRequestEventPayload
  'pullRequest.checksFailed': PullRequestEventPayload
  'pullRequest.checksPassed': PullRequestEventPayload
  'pullRequest.reviewReceived': PullRequestEventPayload
  'pullRequest.changesRequested': PullRequestEventPayload
  'pullRequest.approved': PullRequestEventPayload
  'workItem.statusChanged': { workItemId: string; statusCategory: 'todo' | 'in-progress' | 'done' }
  'task.selected': { workItemId: string }
  'job.started': { jobId: string }
  'job.completed': { jobId: string }
  'job.failed': { jobId: string; error: string }
  'session.started': { sessionId: string; jobId?: string }
  'session.completed': { sessionId: string }
  'plugin.unhealthy': { pluginId: string; reason: string }
  'plugin.healthy': { pluginId: string }
  'settings.changed': { pluginId: string; config: unknown }
  'plugin.installed': { pluginId: string; version: string }
  'plugin.updated': { pluginId: string; previousVersion: string; version: string }
  'plugin.uninstalled': { pluginId: string }
  'plugin.activated': { pluginId: string }
  'plugin.deactivated': { pluginId: string }
}

export type EventHandler<K extends keyof EventMap> = (
  payload: EventMap[K],
) => void | Promise<void>

export interface EventBus {
  on<K extends keyof EventMap>(event: K, handler: EventHandler<K>): () => void
  emit<K extends keyof EventMap>(event: K, payload: EventMap[K]): void
}

/** Provider-neutral lifecycle categories used to render work-item status consistently. */
export type StatusCategory = 'todo' | 'in-progress' | 'done' | 'unknown'

export interface IssueTransition {
  name: string
  toStatus: WorkItemStatus
  toStatusLabel: string
  toStatusCategory?: StatusCategory
}

export interface WorkItemProvider {
  id: string
  label: string
  list(): Promise<WorkItem[]>
  get(id: string): Promise<WorkItem | undefined>
  updateStatus?(id: string, status: WorkItemStatus): Promise<void>
  addComment?(id: string, body: string): Promise<void>
  getTransitions?(id: string): Promise<IssueTransition[]>
  transition?(id: string, name: string): Promise<void>
  create?(params: WorkItemCreateParams): Promise<WorkItem>
}

export interface WorkItemRegistry {
  register(source: WorkItemProvider): void
  unregister(id: string): void
}

/**
 * Host theme exposed to plugin renderer iframes via
 * `window.agentkeeperPlugin.getTheme()` / `onThemeChanged()`. The same tokens
 * are already set as CSS custom properties on the iframe's root element, so
 * most renderers only need `var(--background)` etc. in their styles.
 */
export interface PluginRendererTheme {
  variant: 'light' | 'dark'
  /** CSS custom properties keyed by name (e.g. `--background`). New tokens may be added; treat unknown keys as optional. */
  tokens: Readonly<Record<string, string>>
}

/** Session summary returned by `getWorkItemSessions`, scoped to the calling plugin's provider. */
export interface PluginWorkItemSession {
  id: string
  itemId: string
  status: string
  title?: string | null
  lastActivityAt: number
}

/**
 * The bridge the host installs as `window.agentkeeperPlugin` in a plugin's
 * renderer iframe. Declare it once in the renderer entry:
 *
 * ```ts
 * import type { PluginRendererApi } from '@agentkeeper/sdk'
 * declare global { interface Window { agentkeeperPlugin: PluginRendererApi } }
 * ```
 */
export interface PluginRendererApi {
  readonly pluginId: string
  /** The `renderer.views` entry this document was opened for. */
  readonly viewId: string
  /** The active session's local ID when opened in its right panel. */
  readonly sessionId?: string
  getRoute(): string
  /** Returns an unsubscribe function. */
  onRouteChanged(listener: (path: string) => void): () => void
  /** Navigates to a route declared in this plugin's manifest; undeclared paths are ignored. */
  navigate(path: string): void
  /** Calls a command registered by this plugin's backend. Rejects with the command's error message. */
  invoke<T = unknown>(command: string, args?: unknown): Promise<T>
  /** Asks the host to open an http(s) URL in the browser after user confirmation. */
  openExternal(url: string): void
  /** Opens the host's session composer for one of this plugin's work items. */
  startSession(itemId: string, projectPath?: string): void
  getWorkItemSessions(itemId?: string): Promise<PluginWorkItemSession[]>
  openSession(sessionId: string): void
  getTheme(): PluginRendererTheme
  /** Fires after the host has already updated the CSS custom properties. Returns an unsubscribe function. */
  onThemeChanged(listener: (theme: PluginRendererTheme) => void): () => void
  getLocale(): PluginLocale
  /** Fires when the user changes the UI language or regional format. Returns an unsubscribe function. */
  onLocaleChanged(listener: (locale: PluginLocale) => void): () => void
}

export type UISlot =
  | 'sidebar.primary'
  | 'session.detail.tabs'
  | 'worktree.toolbar'
  | 'commandPalette'
  | 'settingsPanels'
  | 'roleTemplates'

export interface UIContribution {
  id: string
  label?: string
  icon?: string
  order?: number
}

export interface SessionDetailTabContribution extends UIContribution {
  /** A view ID declared in the contributing plugin's `renderer.views`. */
  view: string
}

export interface UIContributions {
  contribute(slot: 'session.detail.tabs', contribution: SessionDetailTabContribution): () => void
  contribute(slot: Exclude<UISlot, 'session.detail.tabs'>, contribution: UIContribution): () => void
}

export interface CommandDefinition {
  id: string
  label: string
  handler: (args: unknown) => unknown | Promise<unknown>
}

export interface CommandRegistry {
  register(cmd: CommandDefinition): () => void
}

export interface BackgroundWork {
  every(intervalMs: number, fn: () => void | Promise<void>): () => void
  once(fn: () => void | Promise<void>, options?: { delayMs?: number }): () => void
}

// ────────────────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────────────────

export function definePlugin<TSettings>(plugin: Plugin<TSettings>): Plugin<TSettings> {
  return plugin
}

export * from './manifest.js'
export * from './protocol.js'
export * from './l10n.js'
