import type { BrowserAgentClick, BrowserCommand, BrowserFindResult, BrowserPage, BrowserShortcut, BrowserTab, BrowserTabsChanged, ForwardedPort, ForwardsChanged, OpenLinkInput, PickedElement } from './browser'
import type { ReviewNote, NewReviewNote } from './diffs'
import type { DiffSource, DiffResult, DiffCommit, TurnSnapshot } from './diffs'
// Shared between main, preload, and renderer. Pure types/constants only — no
// runtime imports from Electron or Node.

import type { IssueTransition, StatusCategory, WorkItem, WorkItemCreateParams, WorkItemReference, WorkItemStatus } from '@agentkeeper/sdk'
export type { IssueTransition, StatusCategory, WorkItem, WorkItemCreateParams, WorkItemReference, WorkItemStatus }
import type { PluginBackendPlacement, PluginManifest, PluginPermission } from '@agentkeeper/sdk'
import type { ProjectScope, RuntimeId } from './runtime-identity'
import type { MachineLinkRequest, MachineLinkResponse } from './machine-links'
import type { ClientSettings, RuntimeSettings } from './settings-ownership'
export type { ProjectScope, RuntimeId } from './runtime-identity'
import type { ThemePreference, ThemeSettings } from './theme'
import type { ActionKind, ActionLifecycleEvent, ActionPlatform, ProjectConfigIssue, ResolvedProjectAction } from './project-config'
import type {
  CreateEnvironmentInput,
  EnvironmentDestroyPreview,
  EnvironmentDestroyResult,
  EnvironmentInfo,
  EnvironmentSsh,
  ResolvedEnvironmentRecipe,
} from './environments'
import type { HarnessApprovalRequest, HarnessCapabilities, HarnessConfigurationDescriptor, HarnessAuthenticationDescriptor, HarnessLimitSnapshot, HarnessPermissionMode, SessionControlDescriptor } from '@agentkeeper/core'
export type { HarnessLimitSnapshot, HarnessLimitWindow } from '@agentkeeper/core'
export type { HarnessCapabilities, HarnessPermissionMode, HarnessConfigurationDescriptor, HarnessAuthenticationDescriptor, SessionControlDescriptor, SessionControlSelection, SessionControlValue } from '@agentkeeper/core'

// ─── General (no-project) sessions ─────────────────────────────────────────

/** True when a session has no project attached (`projectPath` is null). No-project
 *  chats run with `os.homedir()` as their cwd and skip all project-scoped
 *  features (worktrees, plan MCP tools, project roles/agencies). */
export function isGeneralProject(projectPath: string | null | undefined): projectPath is null | undefined {
  return !projectPath
}

export interface AssignmentActivity {
  remote?: { title: string; host: string; profile: string; harnessId: string; code?: import('./remote-assignment').ReturnedCode }
  id: string
  workerSessionId: string
  status: 'queued' | 'running' | 'completed' | 'blocked' | 'failed' | 'interrupted'
  delivery: 'pending' | 'collected' | 'dispatched' | 'suppressed'
  result: string | null
  createdAt: number
}

// ─── Attachments ────────────────────────────────────────────────────────────

export interface Attachment {
  name: string
  mimeType: string
  /** base64 for images; UTF-8 text for everything else */
  content: string
}

export interface DraftRecord {
  text: string
  attachments: Attachment[]
}

export interface ComposerPredictionMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface ComposerPredictionRequest {
  agentLocalId: string
  sourceEventId: string
  messages: ComposerPredictionMessage[]
}

export interface ComposerPredictionResult {
  sourceEventId: string
  suggestion: string | null
}

// ─── Remote sources ─────────────────────────────────────────────────────────

export interface RemoteSource {
  type: 'github' | 'gitlab' | 'bitbucket'
  /** owner/repo slug */
  repo: string
  /** git remote name, e.g. "origin" */
  remote: string
  url: string
}

/** Provider-neutral metadata persisted for a project's configured Git remote. */
export interface ProjectRemote {
  name: string
  url: string
  provider?: string
  repository?: string
}

// ─── Projects ───────────────────────────────────────────────────────────────

export interface RecentProject {
  path: string
  name: string
  remotes: ProjectRemote[]
  lastOpenedAt: number
}

export interface CreateProjectParams {
  name: string
  parentDir: string
  dirName: string
}

export const CLONE_TIMEOUT_MS = 20 * 60_000

export interface CloneProjectParams {
  url: string
  parentDir: string
}

export interface GitChange {
  path: string
  status: string
}

export type FileContent =
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'binary' }
  | { kind: 'missing' }

export interface GitStatus {
  staged: GitChange[]
  unstaged: GitChange[]
  untracked: string[]
}

export interface CommitGroup {
  message: string
  files: string[]
  explanation: string
}

export interface CommitSuggestion {
  overview: string
  groups: CommitGroup[]
}

export interface FsEntry {
  name: string
  path: string
  isDirectory: boolean
}

export interface FileSearchResult {
  /** Relative to the searched root, `/`-separated. */
  path: string
  name: string
}

export interface GitStatusChangedEvent {
  projectPath: string
}

export interface GitBranchChangedEvent {
  projectPath: string
}

export interface BranchInfo {
  name: string
  isCurrent: boolean
  /** Repo default branch (origin/HEAD target, falling back to main/master). Always listed first. */
  isDefault: boolean
  isRemote: boolean
  upstream: string | null
  /** As of last fetch. */
  ahead: number
  /** As of last fetch. */
  behind: number
  lastCommitSubject: string
  lastCommitDate: string
  /** Set when the branch is checked out in a worktree — cannot be switched to in the main repo. */
  worktreePath: string | null
  /** Checkout-recency ordinal from the reflog (0 = most recent). null = not in recent history. */
  recentRank: number | null
}

/** What the pull request form starts from. */
export interface PullRequestContext {
  /** null on a detached HEAD. */
  branch: string | null
  defaultBranch: string | null
  /** The branch the work started from, else the default branch. */
  baseBranch: string | null
  branches: string[]
  uncommitted: number
}

export interface PushedBranch {
  branch: string
  /** `owner/name` it was pushed to; null when the remote's host is unknown. */
  repository: string | null
}

export interface PullRequestSuggestion {
  title: string
  body: string
}

export interface SwitchBranchOptions {
  /** Push through the dirty-tree soft-reject. Changes are carried over, never discarded. */
  allowDirty?: boolean
}

export type SwitchResult =
  | { ok: true }
  /** Our soft-reject; retry with allowDirty to push through. */
  | { ok: false; blocked: 'dirty' }
  /** Git refused; uncommitted changes would be overwritten. Needs commit/stash. */
  | { ok: false; blocked: 'conflict'; reason: string }
  /** A session is running with cwd == projectPath. Never forceable. */
  | { ok: false; blocked: 'live-session' }
  /** Any other git failure (missing branch, index.lock, …). */
  | { ok: false; blocked: 'git-error'; reason: string }

export interface FsChangedEvent {
  projectPath: string
}

// ─── Plan todos ─────────────────────────────────────────────────────────────

export type PlanTodoStatus = 'pending' | 'in_progress' | 'completed' | 'partial'

export interface PlanTodo {
  id: string
  content: string
  status: PlanTodoStatus
  priority?: string
}

// ─── Sessions (historical, JSONL-backed) ────────────────────────────────────

export interface SessionSummary {
  harnessId?: string
  id: string
  path: string
  startedAt: number
  lastActivityAt: number
  messageCount: number
  model: string | null
  firstUserMessage: string | null
  gitBranch: string | null
}

export type EventKind =
  | 'user'
  | 'assistant'
  | 'system'
  | 'progress'
  | 'summary'
  | 'other'

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string; signature?: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown; toolKind?: string }
  | {
      type: 'tool_result'
      tool_use_id: string
      deferred?: { position: number; block: number; uuid: string }
      content: unknown
      is_error?: boolean
      /** Set when the harness reports it (Codex command executions). */
      exit_code?: number
      duration_ms?: number
    }
  | { type: 'image'; source: unknown }
  | { type: 'unknown'; raw: unknown }

export interface TranscriptEvent {
  /** Source harness when a session spans several native transcripts. */
  harnessId?: string
  uuid: string
  parentUuid: string | null
  timestamp: string
  kind: EventKind
  role: 'user' | 'assistant' | 'system' | null
  isMeta: boolean
  isSidechain: boolean
  model: string | null
  content: ContentBlock[]
  parentToolUseId: string | null
  systemSubtype: string | null
}

export interface SearchHit { sessionId: string; agentId?: string; snippet: string }
export interface SearchTarget { sessionId: string; projectPath: string | null; harnessId?: string }
export type TranscriptRequest =
  | { kind: 'page'; before?: number }
  | { kind: 'find'; query: string }
  | { kind: 'tool'; position: number; block: number; uuid: string }

export interface SessionTranscript {
  before?: number
  matches?: { position: number; uuid: string }[]
  id: string
  path: string
  projectPath: string | null
  gitBranch: string | null
  versions: string[]
  events: TranscriptEvent[]
  lastActivityAt: number
}

// ─── Live sessions (Agent SDK–driven) ───────────────────────────────────────

/** Harness-defined; valid values come from `HarnessInfo.permissionModes`. */
export type PermissionMode = string

/** Whether a mode may be offered for selection. Harnesses without approval
 *  routing keep `requiresApproval` on modes that would stall on a prompt
 *  nobody sees. Sessions already in such a mode keep it; it just isn't offered. */
export function isOfferedPermissionMode(mode: HarnessPermissionMode): boolean {
  return !mode.requiresApproval
}

export interface HistoricalSessionSource {
  sdkSessionId: string
  projectPath: string | null
  harnessId: string
  /** Resume the original CLI thread. Omit to keep the history-linked behavior. */
  native?: boolean
}

export interface SessionTerminal {
  id: string
  title: string
  cwd: string
}

export interface SessionTerminalOwner extends SessionTerminal {
  sessionId: string
}

export type LiveSessionStatus =
  | 'starting'
  | 'running'
  | 'idle'
  | 'blocked'
  | 'suspended'
  | 'completed'
  | 'inactive'
  | 'error'

export function canSwitchTarget(status?: LiveSessionStatus): boolean {
  return status === 'idle' || status === 'suspended' || status === 'inactive' || status === 'error'
}

export interface RoleHandoff {
  solo: boolean
  permissionMode: PermissionMode | null
  effort: RoleEffort | null
}

export interface Agent {
  handoff?: RoleHandoff
  transcriptHistory?: Array<{ harnessId: string; sdkSessionId: string }>
  localId: string
  sessionLocalId: string
  sdkSessionId: string | null
  /** Agency roles may pin a harness/model that differs from the session's. */
  harnessId?: string | null
  model?: string | null
  roleId: string | null
  roleName: string | null
  roleInstanceIndex: number | null
  initialPrompt: string
  isEntryPoint: boolean
  status: LiveSessionStatus
  startedAt: number
  lastActivityAt: number
}

export interface Session {
  /** Raw peer assignment IDs. Only join chats when both runtimes report the relationship. */
  remoteParent?: { assignmentId: string; parentId: string }
  remoteChildren?: { assignmentId: string; workerId: string; host: string }[]
  localId: string
  /** The standalone session that launched this one, if any. */
  parentSessionId?: string | null
  /** The logical project the session belongs to. null = no-project (general) session. */
  projectPath: string | null
  worktreePath: string | null
  branch: string | null
  model: string | null
  effort: RoleEffort | null
  permissionMode: PermissionMode | null
  /** Harness adapter id that ran this session (e.g. 'claude-code'). Determines
   *  JSONL layout and message-uuid lookup. Always set on persisted sessions;
   *  may be undefined on transient renderer-constructed sessions. */
  harnessId?: string
  initialPrompt: string
  agencyName: string | null
  agencyId: string | null
  agencyScope: AgencyScope | null
  startedAt: number
  lastActivityAt: number
  lastUserMessageAt: number | null
  status: LiveSessionStatus
  workItem: WorkItemReference | null
  title: string | null
  planState: PlanTodo[] | null
  /** Reply language resolved at launch. null = created before session languages; no instruction. */
  responseLanguage?: import('./session-language').ResponseLanguage | null
  /** Computed — not stored; populated by registry queries. */
  agentCount?: number
}

export interface StartSessionParams {
  generatedTitle?: string
  /**
   * Caller-supplied agent id. For solo sessions this is also the session id.
   * If omitted, main generates one — the value returned from start() is authoritative.
   */
  localId?: string
  /**
   * Pre-supplied agent UUID. When provided the agent is attached to an existing
   * session instead of creating a new session row.
   */
  agentLocalId?: string
  /**
   * Attach this agent to an existing session. When set, no session row is
   * created — only an agents row. Omit for solo sessions (session and agent
   * share the same UUID).
   */
  sessionLocalId?: string
  /** The logical project the session belongs to (the main repo root).
   *  null = no-project (general) session. */
  projectPath: string | null
  /**
   * Actual cwd for the SDK subprocess. Defaults to projectPath. Set this
   * to a worktree path when a session should run in a separate branch/dir.
   */
  worktreePath?: string
  initialPrompt: string
  model?: string
  /** Harness adapter id to run this session on. Defaults to the active harness. */
  harnessId?: string
  effort?: RoleEffort
  permissionMode?: PermissionMode
  /** Role-derived options — appended to the default Claude Code preset. */
  systemPromptAppend?: string
  /** Tools removed from the model's context entirely (hard deny). */
  disallowedTools?: string[]
  roleId?: string
  /** 1-based instance index within the role. */
  roleInstanceIndex?: number
  /** Agency definition id — persisted so resumeAgency can reload the agency config. */
  agencyId?: string
  /** Scope of the agency definition. */
  agencyScope?: AgencyScope
  /** Provider-addressed work item to attach as context for the session. */
  workItem?: WorkItemReference | null
  /** Resume an existing SDK session by its session_id. When set, the session
   *  starts in 'idle' and no initial prompt is pushed to the queue. */
  resumeSdkSessionId?: string
  /** Attachments to include with the initial user message. */
  initialAttachments?: Attachment[]
  /** Role display name — persisted so the registry can show it without a role lookup. */
  roleName?: string
  /** Agency display name — persisted for the same reason. */
  agencyName?: string
  /** Whether this agent is the entry point (received the user's original prompt). */
  isEntryPoint?: boolean
  /** IDs of McpServerEntry entries from AppSettings.mcpServers to activate for this session. Omit to use the enabled ones. */
  mcpServerIds?: string[]
  /** Reply language for a new session. Omitted = `defaultSessionLanguage`. Ignored when attaching to an existing session. */
  responseLanguage?: import('./session-language').SessionLanguageSetting
}

export interface AddAgentParams {
  roleName?: string
  roleId?: string
  initialPrompt: string
  model?: string
  effort?: RoleEffort
  permissionMode?: PermissionMode
  systemPromptAppend?: string
}

// ─── Worktrees ──────────────────────────────────────────────────────────────

export type WorktreeRequest = { baseRef?: string } & (
  | { branchRequest: string }
  | { sessionPrompt: string; harnessId?: string }
)

export interface WorkspaceHistory {
  repository: string
  commits: string[]
}

export interface WorkspaceTransfer {
  repository: string
  head: string
  base: string
  bundle?: { data: string; sha256: string }
  patch: string
  staged: string
  commits: number
  files: string[]
  newFiles: TransferredFile[]
}

/** A file Git does not track yet. Without a patch it is too large to send. */
export interface TransferredFile {
  path: string
  size: number
  patch?: string
}

export interface WorktreeInfo {
  path: string
  branch: string
  head: string
  /** Present when worktree.created actions ran (or were skipped). */
  setup?: LifecycleReport
}

export interface LifecycleReport {
  event: ActionLifecycleEvent
  /** `untrusted`: nothing ran; the user was told why. */
  outcome: 'ok' | 'failed' | 'untrusted' | 'none'
  copied: string[]
  runs: ActionRun[]
}

export type WorktreeRecordStatus = 'active' | 'archived' | 'removed'

export interface WorktreeRecord {
  path: string
  projectPath: string
  branch: string | null
  /** Branch the worktree should be merged back into; null when unknown. */
  baseRef: string | null
  head: string | null
  createdBySession: string | null
  createdAt: number
  /** False for worktrees AgentKeeper found but did not create. */
  owned: boolean
  status: WorktreeRecordStatus
  archivedTag: string | null
  removedAt: number | null
}

export type WorktreeMergeState = 'merged' | 'squash-merged' | 'pr-merged' | 'archived' | 'unmerged'

export type WorktreeSafetyReasonCode =
  | 'main-checkout'
  | 'not-owned'
  | 'already-removed'
  | 'uncommitted-changes'
  | 'untracked-files'
  | 'unmerged'
  | 'git-error'
  | 'live-session'
  | 'parked-session'
  | 'agency-runtime'
  | 'running-action'
  | 'pending-approval'

export interface WorktreeSafetyReason {
  code: WorktreeSafetyReasonCode
  /** File count for uncommitted-changes / untracked-files. */
  count?: number
  /** Merge target for unmerged. */
  base?: string | null
  /** Agent, agency instance, action run, or approval id. */
  id?: string
  sessionLocalId?: string | null
  detail?: string
}

export interface WorktreeEvaluation {
  path: string
  projectPath: string | null
  exists: boolean
  branch: string | null
  head: string | null
  base: string | null
  merge: WorktreeMergeState | null
  owned: boolean
  status: WorktreeRecordStatus | null
  createdBySession: string | null
  createdAt: number | null
  /** Tag cleanup will create (unmerged) or already created (archived). */
  archiveTag: string | null
  safe: boolean
  reasons: WorktreeSafetyReason[]
}

// ─── Task cleanup ────────────────────────────────────────────────────────────

export type CleanupScope =
  | { kind: 'session'; id: string }
  | { kind: 'agencyInstance'; id: string }
  | { kind: 'plan'; id: string; projectPath: string }
  /** Settings → Worktrees: remove chosen worktrees without stopping anything. */
  | { kind: 'worktrees'; projectPath: string; paths: string[] }

export interface CleanupPlanSession {
  localId: string
  title: string | null
  agencyName: string | null
  /** At least one agent is running, parked, or waiting on a usage limit. */
  live: boolean
  agents: Array<{ agentLocalId: string; label: string; status: string }>
}

export interface CleanupHandoff {
  changes: string
  checks: string
  unresolvedDecisions: string
  nextAction: string
}
export interface CleanupEvidence {
  feedback: Array<{ id: string; worktree_path: string; status?: string; body?: string; snippet?: string; file?: string }>
  workers: Array<{ id: string; workerSessionId: string; status: string; result: string | null; delivery: string }>
  artifacts: Array<{ path: string; turnRefs: string[]; files: string[]; fileCount?: number; error?: string }>
}

export interface CleanupPlan {
  scope: CleanupScope
  projectPath: string | null
  sessions: CleanupPlanSession[]
  worktrees: WorktreeEvaluation[]
  /** Associated plan; cleanup never accepts or completes it. */
  planId: string | null
  generatedAt: number
  evidence?: CleanupEvidence
}

export interface CleanupOptions {
  handoff?: CleanupHandoff
  /** Worktrees the user chose to remove despite uncommitted or untracked files. */
  forcePaths?: string[]
  /** Push archive tags to the remote as well. */
  pushArchiveTags?: boolean
  /** Worktrees to leave alone this time. */
  skipPaths?: string[]
}

export type CleanupWorktreeOutcome = 'removed' | 'kept' | 'skipped' | 'failed'

export interface CleanupWorktreeReport {
  path: string
  branch: string | null
  outcome: CleanupWorktreeOutcome
  archiveTag: string | null
  tagPushed: boolean
  forced: boolean
  prunedTurnRefs?: number
  archivedReviewNotes?: number
  reasons: WorktreeSafetyReason[]
  cleanup?: LifecycleReport
  error?: string
}

export interface CleanupReport {
  handoff?: CleanupHandoff
  evidence?: CleanupEvidence
  runId: string
  scope: CleanupScope
  status: CleanupRunStatus
  stoppedSessions: string[]
  worktrees: CleanupWorktreeReport[]
  planCompleted: string | null
  startedAt: number
  endedAt: number | null
  error?: string
}

export type CleanupRunStatus = 'running' | 'completed' | 'failed' | 'interrupted'

export interface CleanupRunSummary {
  id: string
  scope: CleanupScope
  projectPath: string | null
  status: CleanupRunStatus
  startedAt: number
  endedAt: number | null
  report: CleanupReport | null
}

export type CleanupProgressStep = 'stop-sessions' | 'archive' | 'push-tag' | 'remove' | 'complete-plan' | 'done'

export interface CleanupProgressEvent {
  runId: string
  step: CleanupProgressStep
  path?: string
  state: 'started' | 'finished' | 'failed'
  message?: string
}

/** A provider said work linked to a task finished; the app may offer cleanup. */
export interface CleanupOffer {
  id: string
  trigger: 'pull-request-merged' | 'work-item-done'
  title: string
  scope: CleanupScope
  projectPath: string | null
  /** PR number or issue key the offer came from. */
  reference: string
  createdAt: number
}

export type TaskCleanupTriggerMode = 'ask' | 'automatic' | 'off'

export interface ManagedWorktree extends WorktreeEvaluation {
  /** Title of the session that created it, when still known. */
  ownerTitle: string | null
  /** No commit or session activity for 14 days. */
  stale: boolean
  lastActivityAt: number | null
}

export type RemoveWorktreeResult =
  | { removed: true; cleanup?: LifecycleReport }
  | { removed: false; cleanup: LifecycleReport }

// ─── Project actions ─────────────────────────────────────────────────────────

export type ActionRunTrigger = 'user' | 'lifecycle' | 'agent' | 'feature'
export type ActionRunStatus = 'running' | 'ready' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out' | 'interrupted'

export interface BrowserEvidence {
  revision: string | null
  url: string
  capturedAt: number
  sessionLocalId: string
  tabId: string
  screenshot: string
  consoleErrors: string[]
  networkErrors: string[]
}

export interface ActionRun {
  revision?: string | null
  historical?: boolean
  evidence?: BrowserEvidence[]
  id: string
  projectPath: string
  worktreePath: string
  actionId: string
  trigger: ActionRunTrigger
  agentLocalId: string | null
  status: ActionRunStatus
  startedAt: number
  endedAt: number | null
  exitCode: number | null
  url: string | null
  /** Last 64 KB of combined output. */
  outputTail: string
  /** Live server runs only: attach as a terminal tab. */
  terminalId: string | null
}

export type ProjectTrustState = 'none' | 'trusted' | 'untrusted'

export interface ProjectConfigFileInfo {
  path: string
  exists: boolean
  text: string | null
}

export interface ProjectActionsState {
  projectPath: string
  platform: ActionPlatform
  actions: ResolvedProjectAction[]
  environments: ResolvedEnvironmentRecipe[]
  issues: ProjectConfigIssue[]
  hash: string | null
  trust: ProjectTrustState
  files: { project: ProjectConfigFileInfo; local: ProjectConfigFileInfo }
  /** False when project.local.json is not git-ignored, so it might be committed. */
  localIgnored: boolean
}

export interface RunProjectActionInput {
  projectPath: string
  /** Defaults to the project checkout. */
  worktreePath?: string | null
  actionId: string
}

export type RunProjectActionResult =
  | { status: 'started'; run: ActionRun }
  | { status: 'untrusted'; state: ProjectActionsState }

export type SaveProjectConfigResult =
  | { ok: true; state: ProjectActionsState }
  | { ok: false; issues: ProjectConfigIssue[] }

export interface ActionRunOutputEvent {
  runId: string
  chunk: string
}

export interface ProjectActionNotice {
  projectPath: string
  worktreePath: string | null
  kind: 'trust-required' | 'lifecycle-skipped' | 'lifecycle-running' | 'lifecycle-failed' | 'lifecycle-done'
  event?: ActionLifecycleEvent
  actionId?: string
  run?: ActionRun
  /** On lifecycle-done: whether every hook succeeded. */
  ok?: boolean
}

export type { ActionKind, ActionLifecycleEvent, ResolvedProjectAction, ProjectConfigIssue }

export interface GitDiffStatFile {
  file: string
  added: number
  removed: number
}

// ─── Skills ─────────────────────────────────────────────────────────────────

export interface SkillApproval {
  id: string
  reviewToken: string
  approved: true
}

export interface SkillPreview {
  reviewToken: string
  commit: string
  files: { path: string; content: string }[]
  findings: { path: string; line?: number; reason: 'script' | 'command' | 'injection' | 'automatic' }[]
  blocked: boolean
  id: string
  name: string
  description: string
}

export interface Skill {
  providerPackage?: import('./skill-packages').PackageProvider
  id: string
  scope: 'project' | 'global'
  /** Owning project for project-scoped skills, including in the All view. */
  projectPath?: string
  /** Stable physical identity. Symlinked registrations share one record. */
  path: string
  /** Every on-disk registration that resolves to this skill. */
  locations: string[]
  /** Harnesses that discover at least one of the registrations. */
  harnessIds: string[]
  /** True when the physical skill lives in AgentKeeper's canonical store. */
  managed: boolean
  /** Another physical skill with this id exists at the same scope. */
  conflict: boolean
  /** Grouping key: a `ns:` name prefix, else the skills-CLI install source, else 'local'. */
  namespace: string
  name: string
  description: string
  /** `argument-hint` frontmatter, shown as ghost text after `/name`. */
  argumentHint?: string
  /** False when the skill opts out of user invocation (`user-invocable: false`). */
  userInvocable: boolean
  body: string
}

export interface RemoveSkillsResult {
  /** `Skill.path` of every skill that was removed. */
  removed: string[]
  failed: { path: string; error: string }[]
}

// ─── Commands ────────────────────────────────────────────────────────────────

export interface SlashCommand {
  id: string
  /** 'plugin' = read-only; contributed by an installed Claude Code plugin. */
  scope: 'project' | 'global' | 'plugin'
  projectPath?: string
  path: string
  locations: string[]
  harnessIds: string[]
  shared: boolean
  conflict: boolean
  representation?: 'markdown' | 'generated'
  name: string
  body: string
  /** Human-readable plugin name when scope === 'plugin'. */
  pluginName?: string
}

/** One entry in the composer's `/` menu for a specific harness: an AgentKeeper
 *  command (expanded locally) or a skill the harness invokes natively. */
export interface Invocable {
  kind: 'command' | 'skill'
  /** Typed after `/`; plugin entries are namespaced `plugin:name`. */
  name: string
  description: string
  argumentHint?: string
  source: 'project' | 'global' | 'plugin'
  pluginName?: string
}

// ─── Roles ──────────────────────────────────────────────────────────────────

export type RoleScope = 'project' | 'global'

/** Harness-defined effort id; valid values come from the selected model's
 *  `AvailableModel.effortLevels`, never from a fixed list. */
export type RoleEffort = string

/** Shape guard only — whether a level applies is the harness's call. */
export function isEffortId(value: unknown): value is RoleEffort {
  return typeof value === 'string' && /^[\w.-]{1,40}$/.test(value)
}

export type PolicyDecision = 'allow' | 'prompt' | 'forbidden'
export type PolicyScope = 'global' | 'project' | 'role'

/** A command prefix rule. Each pattern entry is one argv token; an array entry
 *  lists alternatives for that position. `match`/`notMatch` are example
 *  commands checked when the rule loads. */
export interface PolicyRule {
  pattern: Array<string | string[]>
  decision: PolicyDecision
  justification?: string
  match?: string[]
  notMatch?: string[]
}

export interface PolicyFileState {
  scope: Exclude<PolicyScope, 'role'>
  path: string
  exists: boolean
  /** Valid rules only; invalid ones are listed in `errors` and dropped on save. */
  rules: PolicyRule[]
  errors: Array<{ index: number | null; message: string }>
}

export interface PolicyTestResult {
  /** null: no rule decides; the harness's own behavior applies. */
  decision: PolicyDecision | null
  match: { scope: PolicyScope; source: string; rule: PolicyRule } | null
  segments: string[][]
  opaque: boolean
  errors: Array<{ scope: PolicyScope; source: string; index: number | null; message: string }>
}

export interface Role {
  id: string
  scope: RoleScope
  path: string
  name: string
  description: string
  harnessId: string | null
  model: string | null
  effort: RoleEffort | null
  systemPrompt: string
  icon?: string
  accent?: string
  policy?: PolicyRule[]
}

export type RoleDraft = Omit<Role, 'scope' | 'path'>

export interface RolesGenerateResult {
  id: string
  name: string
  description: string
  systemPrompt: string
}

// ─── Agencies ───────────────────────────────────────────────────────────────

export type AgencyScope = 'project' | 'global'

export type OnFailurePolicy = 'block' | 'continue' | 'retry'

export interface RoleSlot {
  roleId: string
  // count and min/max are mutually exclusive sizing modes (see parseAgency in
  // main/agencies.ts): count wins when both are given in the role file — min/max
  // are only parsed when count is absent.
  count?: number   // static — always this many (undefined = 1)
  min?: number     // dynamic floor
  max?: number     // dynamic ceiling
  openMessaging?: boolean
  onFailure?: OnFailurePolicy
  pauseForReview?: boolean
}

/** Live scaling state for one role of a running agency. `live` counts instances
 *  holding a slot against `ceiling`; retired ones keep their ids but are
 *  excluded. Sizing config alone cannot express this — an elastic role's ids
 *  accumulate across a run while its live population stays under the ceiling. */
export interface AgencyRoleCapacity {
  roleId: string
  live: number
  floor: number
  ceiling: number
  busy: number
  idle: number
  queued: number
}

export interface AgencyScalingUpdate extends AgencyRoleCapacity {
  agencyInstanceId: string
}

export interface Agency {
  id: string
  scope: AgencyScope
  path: string
  name: string
  description: string
  roles: RoleSlot[]
  flows: Array<[string, string, string?, string?]>
  entryPoints: string[]
  notes: string
  layout?: Record<string, { x: number; y: number }>
}

export type AgencyDraft = Omit<Agency, 'scope' | 'path'>

/** Parameters to launch an agency: creates one shared worktree (optional)
 *  and spawns one session per role. Entry-point roles receive initialPrompt. */
export interface StartAgencyParams {
  /** null = no-project (general) agency. */
  projectPath: string | null
  agencyId: string
  agencyScope: AgencyScope
  initialPrompt: string
  initialAttachments?: Attachment[]
  useWorktree: boolean
  /** Exact branch/ref the new worktree branch starts from. */
  baseBranch?: string
  branch?: string
  model?: string
  /** Harness adapter used by every member of this agency. */
  harnessId?: string
  workItem?: WorkItemReference | null
  /** Reply language for every member. Omitted = `defaultSessionLanguage`. */
  responseLanguage?: import('./session-language').SessionLanguageSetting
}

export interface AgencyInstanceSession {
  /** Agent UUID. */
  localId: string
  /** Session UUID — all agents in the same agency share this. */
  sessionLocalId: string
  roleId: string        // base role id, e.g. "developer"
  instanceId: string    // qualified: "developer-1", "developer-2", etc.
  instanceIndex: number // 1-based
  roleName: string
  harnessId?: string
  model?: string
  isEntryPoint: boolean
  isOverflow: boolean   // true if spawned above the min floor
}

export interface AgencyInstance {
  generatedTitle?: string
  instanceId: string
  agencyId: string
  agencyName: string
  /** null = no-project (general) agency. */
  projectPath: string | null
  worktreePath: string | null
  branch: string | null
  sessions: AgencyInstanceSession[]
}

/** SDK message forwarded to renderer as-is (plain object, structured-clone-safe). */
export interface LiveSessionEvent {
  sessionId: string
  /** Agent that produced this event. Present for all agent-originated events. */
  agentLocalId?: string
  message: unknown
  /** Set on the initial user-message broadcast. Lets the renderer classify the
   *  first message correctly even when it arrives before the agent roster does
   *  (agency startup race): entry-point → real user prompt, otherwise a
   *  synthetic "await peers" brief. */
  isEntryPoint?: boolean
}

/** A composer message sent while its agent was busy and not yet consumed by
 *  the harness. `pending` has been handed to the harness; `held` is kept by
 *  AgentKeeper only (after an interrupt, crash or app restart) and goes out
 *  ahead of the next message or on "send now". */
export interface QueuedMessage {
  id: string
  agentLocalId: string
  sessionLocalId: string
  text: string
  attachmentNames: string[]
  createdAt: number
  state: 'pending' | 'held'
}

export interface QueuedMessagesUpdate {
  sessionLocalId: string
  agentLocalId: string
  /** Full queue for this agent, oldest first. */
  messages: QueuedMessage[]
}

export interface LiveSessionStatusUpdate {
  target?: Pick<Session, 'harnessId' | 'model' | 'effort' | 'permissionMode'> & Pick<Agent, 'sdkSessionId' | 'transcriptHistory' | 'handoff'>
  sessionId: string
  /** Present = agent-level status update; absent = session-level update. */
  agentLocalId?: string
  status?: LiveSessionStatus
  sdkSessionId?: string
  error?: string
  title?: string
  /** Present = the agent's usage-limit hold changed; null = hold released. */
  usageLimit?: UsageLimitHold | null
  /** The user cleared the error; it is not new activity and needs no notification. */
  errorDismissed?: true
}

/** An agent stopped by a plan usage limit, waiting to be continued. */
export interface UsageLimitHold {
  /** The previous process exited after dispatch, before acknowledging completion. */
  uncertain?: boolean
  sessionId: string
  agentLocalId: string
  /** Null when neither the harness nor the last limits reading named a time. */
  resetsAt: number | null
  windowLabel: string | null
  autoContinue: boolean
  /** When auto-continue will next try; null while auto-continue is off. */
  nextAttemptAt: number | null
}

/** Pushed from main to renderer once per query turn, when a result message arrives. */
export interface LiveSessionStats {
  /** Total sessions currently in the in-memory active Map. */
  activeSessionCount: number
  /** Sessions with status 'running' or 'starting'. */
  runningSessionCount: number
  /** Token + cost usage for the completed turn. */
  turnUsage: {
    sessionId: string
    agentLocalId: string
    inputTokens: number
    outputTokens: number
    cacheReadInputTokens: number
    cacheCreationInputTokens: number
    totalCostUsd: number
    inputCostUsd: number
    outputCostUsd: number
    cacheReadCostUsd: number
    cacheCreationCostUsd: number
  }
}

// ─── MCP servers ────────────────────────────────────────────────────────────

export type McpServerType = 'stdio' | 'http' | 'sse'

export interface McpServerEntry {
  id: string
  /** Display name shown in the UI. */
  name: string
  type: McpServerType
  /** stdio: the executable to run. */
  command?: string
  /** stdio: arguments passed to the command. */
  args?: string[]
  /** stdio: extra environment variables for the subprocess. */
  env?: Record<string, string>
  /** stdio: names of the runtime's own environment variables to hand to the subprocess. */
  envPassthrough?: string[]
  /** stdio: directory to start the command in; `~` is the runtime user's home. */
  cwd?: string
  /** http / sse: the endpoint URL. */
  url?: string
  /** http / sse: request headers. */
  headers?: Record<string, string>
  /** Whether sessions that do not pick their own servers use this one. */
  enabledByDefault: boolean
}

// ─── Settings & secrets ─────────────────────────────────────────────────────

/** How to reach a runtime over SSH: `ssh -T <target> agentkeeperd connect --stdio`. */
export interface SshConnectionInput {
  pairingLink?: string
  managedInstall?: boolean
  alternateTargets?: string[]
  target: string
  profile?: string
  remoteCommand?: string
  /** Shown instead of `user@host` when set. */
  name?: string
  /** Set for a disposable environment: ssh trusts only its pinned host key. `managedBy` is the runtime that manages it. */
  environment?: { id: string; identity: EnvironmentSsh['identity']; managedBy: RuntimeId }
}

export interface SavedRuntimeConnection extends SshConnectionInput {
  /** Learned from an authenticated runtime. Never supplied by a route editor. */
  instanceId?: string
  id: RuntimeId
  /** False keeps the connection saved without connecting. */
  enabled: boolean
  /**
   * Set while AgentKeeper, not the user, turned an environment's connection
   * off. `stopping`: a suspend or destroy has started, and the connection
   * comes back if that fails. `suspended`: it waits until someone opens it.
   */
  paused?: 'stopping' | 'suspended'
}

export interface AppSettings {
  /** Runtimes this desktop connects to besides the local one. Client-owned. */
  runtimeConnections: SavedRuntimeConnection[]
  /** In-app browser: where links open, and whether agents get browser tools. */
  browser: import('./browser').BrowserSettings
  shortcuts: import('./shortcuts').ShortcutOverrides
  voice: import('./voice').VoiceSettings
  /** UI catalog. Seeded from the system language until `localeChosen`. */
  locale: import('./i18n/locales').UiLocale
  /** True once the user picks a language; stops startup re-detection. */
  localeChosen: boolean
  /** BCP-47 tag for dates and numbers, or `'match'` to follow the system region. */
  regionalFormat: string
  /** Reply language new sessions start with. */
  defaultSessionLanguage: import('./session-language').SessionLanguageSetting
  /** Explicit user consent for loading mutable unpacked plugins. Default false. */
  pluginDeveloperMode: boolean
  defaultModel: string
  defaultEffort: RoleEffort
  /** When true, new sessions default to creating an isolated git worktree. Default false. */
  defaultUseWorktree: boolean
  /** Generate an optional next-message draft through the selected harness. */
  autoOpenDiff: boolean
  /** Quitting the app leaves this computer's runtime, and the agents in it, running. Default false. */
  keepRuntimeRunning: boolean
  /** This computer's runtime blocks idle sleep while work runs. Default false. */
  keepComputerAwake: boolean
  /** The offer to turn that on, made with the first schedule, was answered. */
  keepRunningOffered: boolean
  composerPredictionsEnabled: boolean
  sessionOrchestrationEnabled: boolean
  /** Delivery used by the primary send action while an agent is running. */
  midTurnDelivery: 'queue' | 'steer'
  /** What happens when a linked PR merges or work item is done: offer cleanup, run it, or nothing. */
  taskCleanupTrigger: TaskCleanupTriggerMode
  /** When true, persisted sessions older than sessionExpiryDays are pruned on app startup and shutdown. Opt-in; default false. */
  sessionExpiryEnabled: boolean
  /** Days of inactivity before a persisted session is auto-pruned, when sessionExpiryEnabled. null = never expire. */
  sessionExpiryDays: number | null
  /** Days of usage history kept by the Usage view. null = forever. */
  usageRetentionDays: number | null
  /** Epoch ms after which history beyond the retention window is deleted.
   *  Set when retention is lowered; raising it again before then cancels. */
  usagePendingPruneAfter: number | null
  theme: ThemePreference
  /** Seed colors, contrast, and fonts per variant; tokens are derived in shared/theme.ts. */
  themes: ThemeSettings
  /** Base UI text size in px; applied as window zoom relative to 14px. */
  uiFontSize: number
  /** Code blocks, diffs, and terminal text size in px. */
  codeFontSize: number
  /** macOS only: sidebar shows the desktop through a vibrancy material. */
  translucentSidebar: boolean
  /** When false, interactive controls keep the arrow cursor like native apps. */
  pointerCursors: boolean
  notifications: 'all' | 'notification-only' | 'sound-only' | 'toast' | 'disabled'
  notificationAttentionOnly: boolean
  notificationSound: 'chime' | 'bell' | 'ping' | 'ding' | 'pulse'
  /** Show the Inbox count on the Dock or taskbar icon. Default true. */
  notificationBadge: boolean
  notificationMutes: import('./notifications').NotificationMutes
  /** User-configured external MCP servers available to sessions. */
  mcpServers: McpServerEntry[]
  /** Active harness adapter id. Defaults to 'claude-code' when undefined. */
  harnessId?: string
  /** Per-harness binary path overrides, keyed by harness id (e.g. claude-code
   *  → /path/to/claude). Empty means PATH lookup with *_BIN env fallback. */
  harnessBins?: Record<string, string>
  /** Non-secret values for adapter-declared configuration fields. */
  harnessConfig?: Record<string, Record<string, string | boolean>>
  /** Sanitized off-catalog model ids merged into catalogs for capable harnesses. */
  customModels?: Record<string, string[]>
  /** Companion-app server. `secretKey` exists only in settings written before
   *  scoped tokens; startup moves it into the token store. */
  mobileServer?: RemoteEndpointSettings & { secretKey?: string }
  /** MCP server that external agents connect to. */
  mcpEndpoint?: RemoteEndpointSettings
  /** Skip the dirty-tree warning when switching branches (changes are carried over, never lost). Default false. */
  gitSwitchWithoutSoftReject?: boolean
  /** Look up newer harness CLI releases in the background. Default true. */
  harnessUpdateChecks: boolean
  /** Last model the user picked, keyed by harness id. New drafts on a harness
   *  start from this when present, before falling back to `defaultModel` — a
   *  pick made while browsing another harness must not leak into it. */
  lastUsedModels?: Record<string, string>
}

// ─── Remote access ──────────────────────────────────────────────────────────

export type RemoteClient = 'mobile' | 'mcp'
export const REMOTE_SCOPES = ['read', 'control', 'debug'] as const
export type RemoteScope = (typeof REMOTE_SCOPES)[number]
/**
 * `admin` exists only for paired devices: no token, and so no MCP client, can hold it.
 * `owner` is another computer's desktop, which gets what an SSH connection gets.
 */
export const DEVICE_SCOPES = ['read', 'control', 'admin', 'owner'] as const
export type DeviceScope = (typeof DEVICE_SCOPES)[number]

/** How much a session may do without the owner. Ordered from least to most. */
export const ACCESS_LEVELS = ['read', 'ask', 'edit', 'full'] as const
export type AccessLevel = (typeof ACCESS_LEVELS)[number]
export type RemoteListenerMode = 'loopback' | 'lan' | 'proxy'
export type RemoteTls =
  | { kind: 'none' }
  | { kind: 'self-signed' }
  | { kind: 'user'; certPath: string; keyPath: string }

export interface RemoteEndpointSettings {
  enabled: boolean
  port: number
  mode: RemoteListenerMode
  /** LAN mode: address of the interface to bind. Empty binds all of them. */
  lanAddress: string
  tls: RemoteTls
  /** Proxy mode: peers whose X-Forwarded-* headers are believed. */
  trustedProxies: string[]
  /** Extra host names clients may use to reach this endpoint. */
  allowedHosts: string[]
}

export type RemoteEndpointState = 'off' | 'needs-token' | 'starting' | 'running' | 'error'

export interface RemoteEndpointStatus {
  state: RemoteEndpointState
  error: string | null
  /** Addresses clients can use, most useful first. */
  urls: string[]
  /** SHA-256 of the served certificate as lowercase hex; null without TLS. */
  fingerprint: string | null
  /** True when clients must pin or trust the certificate themselves. */
  selfSigned: boolean
  /** True when traffic leaves this computer without encryption. */
  insecure: boolean
}

export interface RemoteRelayStatus {
  domain: string
  /** Where paired devices reach this runtime through the relay. */
  url: string
  /** `waiting` until a device is paired or being paired. */
  state: 'waiting' | 'connecting' | 'connected' | 'error'
  error: string | null
}

export interface RemoteAccessState {
  mobile: RemoteEndpointStatus
  mcp: RemoteEndpointStatus
  /** Null without one; absent on runtimes that cannot use one. */
  relay?: RemoteRelayStatus | null
  interfaces: Array<{ name: string; address: string }>
  settings: { mobile: RemoteEndpointSettings; mcp: RemoteEndpointSettings }
  /** Whether this runtime may serve plain HTTP; only the desktop's own local runtime can. */
  plainHttpAllowed: boolean
  /** Who remote clients act as, `owner@host`. */
  identity: string
  /** Whether the caller may create links for another computer. Absent on older runtimes. */
  computerLinks?: boolean
  /** PEM copy of the self-signed certificate for clients that need a CA file. */
  certificatePath: string | null
}

export interface RemoteToken {
  id: string
  name: string
  client: RemoteClient
  scopes: RemoteScope[]
  createdAt: number
  lastUsedAt: number | null
  expiresAt: number | null
}

export interface IssueRemoteTokenInput {
  name: string
  client: RemoteClient
  scopes: RemoteScope[]
  expiresAt?: number | null
}

/** The only time the secret is available. */
export interface IssuedRemoteToken {
  token: RemoteToken
  secret: string
}

export interface RemoteDevice {
  id: string
  name: string
  scopes: DeviceScope[]
  /** The most access a session may have for this device to start or drive it. */
  maxAccess: AccessLevel
  /** Id of the device whose code was used, or null when the owner made it. */
  pairedBy: string | null
  createdAt: number
  lastUsedAt: number | null
  connected: boolean
}

export interface CreatePairingCodeInput {
  scopes: DeviceScope[]
  maxAccess: AccessLevel
  /** Turns on phone access with a self-signed certificate if it is off. */
  enable?: boolean
}

/** Shown once; the code inside `link` is a secret. */
export interface PairingCode {
  id: string
  link: string
  expiresAt: number
  scopes: DeviceScope[]
  maxAccess: AccessLevel
  identity: string
}

export type RemoteAuditResult = 'ok' | 'denied' | 'unauthorized' | 'error'

export interface RemoteAuditEntry {
  id: number
  tokenId: string | null
  tokenName: string | null
  deviceId: string | null
  deviceName: string | null
  client: RemoteClient
  /** HTTP route or MCP tool name. */
  action: string
  result: RemoteAuditResult
  address: string | null
  createdAt: number
}

export interface I18nLanguageOption {
  id: import('./i18n/locales').UiLocale
  endonym: string
}

export interface I18nState {
  locale: import('./i18n/locales').UiLocale
  /** Tag the formatters use after resolving `'match'`. */
  formatLocale: string
  regionalFormat: string
  systemLanguages: string[]
  available: I18nLanguageOption[]
  /** True when `--lang` at launch differs from `locale`; built-in menus lag until restart. */
  restartPending: boolean
}

export interface HarnessInfo {
  id: string
  name: string
  available: boolean
  /** Human-readable reason when `available` is false — shown verbatim in the UI. */
  unavailableReason?: string
  defaultModel: string
  capabilities: HarnessCapabilities
  configuration?: HarnessConfigurationDescriptor
  authentication?: HarnessAuthenticationDescriptor
  /** Adapter-owned session controls such as permission policy and mode. */
  controls?: SessionControlDescriptor[]
  /** Permission modes the harness reports; empty when it takes none. */
  permissionModes: HarnessPermissionMode[]
}

/** Per-harness auth status for the diagnostics surface. `ready` means a usable
 *  credential is present; `detail` explains what's configured. */
export interface HarnessAuthInfo {
  id: string
  /** 'api-key' (key stored), 'cli' (relies on `claude login`), or 'provider'
   *  (open-code style auth store). */
  type: string
  status: 'authenticated' | 'unauthenticated' | 'expired' | 'unknown' | 'not-required'
  /** Authenticated provider ids (opencode) — empty otherwise. */
  providers?: string[]
  detail?: string
}

export interface HarnessConfigurationState {
  values: Record<string, string | boolean>
  secretFields: string[]
}

// ─── Factory reset ──────────────────────────────────────────────────────────

export interface ResetRequest {
  /** settings.json and all stored secrets (keychain API key, etc.). */
  appSettings: boolean
  /** `~/.agentkeeper/` role and agency definitions. */
  globalDefinitions: boolean
  /** `<projectPath>/.agentkeeper/` — set to null to skip. */
  projectDefinitions: { projectPath: string } | null
}

export interface ResetResult {
  appSettingsCleared: boolean
  globalDefinitionsCleared: boolean
  projectDefinitionsCleared: boolean
  errors: string[]
}

// ─── Plans ──────────────────────────────────────────────────────────────────

export type PlanStatus = 'planned' | 'drafting' | 'running' | 'complete' | 'archived'
export type PlanStepStatus = 'pending' | 'running' | 'complete' | 'failed' | 'skipped' | 'replanning'
export type PlanAgentType = 'explorer' | 'main' | 'qa' | 'doc' | string

export interface PlanStep {
  id: string
  title: string
  /** Brief one-liner shown collapsed and in SUMMARY when expanded. */
  summary?: string
  /** Detailed instructions shown under FULL INSTRUCTIONS when expanded. */
  instructions?: string
  /** File paths in scope for this step. */
  filesInScope?: string[]
  model: string
  estimatedMinutes: number
  /** Actual elapsed minutes — set after the step completes. */
  actualMinutes?: number
  agent: PlanAgentType
  parallel: boolean
  status: PlanStepStatus
  /** Pause plan execution after this step completes and wait for the user to manually approve continuation. */
  requiresApproval?: boolean
  /** User-provided context injected into this step's execution prompt. */
  context?: string
}

export interface Plan {
  id: string
  /** Short identifier shown as PL-01, PL-02 etc. Derived from list position if absent. */
  planRef?: string
  title: string
  /** The original prompt that triggered planning. */
  prompt?: string
  workItem?: WorkItemReference | null
  agencyId?: string | null
  agencyScope?: AgencyScope | null
  status: PlanStatus
  estimatedMinutes: number
  createdAt: string
  updatedAt: string
  /** Markdown brief every linked job reads via the get_plan MCP tool. */
  brief?: string
  /** Sessions linked through plan_sessions, oldest first. */
  sessionIds: string[]
  steps: PlanStep[]
}

export type ProgressState = 'working' | 'blocked' | 'done'

export interface ProgressUpdatedEvent {
  sessionLocalId: string
  planId: string | null
}

export interface ProgressReport {
  id: number
  planId: string | null
  sessionLocalId: string
  agentLocalId: string
  stepId: string | null
  state: ProgressState
  note: string
  createdAt: string
}

export type PushReviewVerdict = 'approved' | 'changes_requested'

export interface PushReviewFinding {
  severity: 'blocker' | 'major' | 'minor'
  file?: string
  line?: number
  message: string
}

export interface PushReview {
  id: string
  sessionLocalId: string
  agentLocalId: string
  planId: string | null
  branch: string | null
  baseSha: string
  headSha: string
  verdict: PushReviewVerdict
  summary: string
  findings: PushReviewFinding[]
  createdAt: string
}

export interface PlanJob {
  sessionLocalId: string
  stepId: string | null
  addedAt: string
  /** Current HEAD of the job's checkout; null when it can't be read. */
  headSha: string | null
  latestProgress: ProgressReport | null
  latestReview: PushReview | null
}

export interface SessionActivity {
  planId: string | null
  progress: ProgressReport[]
  reviews: PushReview[]
}

export type PlansCreateInput = Omit<Plan, 'id' | 'createdAt' | 'updatedAt' | 'sessionIds'> & {
  sessionIds?: string[]
}

export interface PlansStepPatch {
  status?: PlanStepStatus
  startedAt?: number | null
  completedAt?: number | null
  failedAt?: number | null
  actualMinutes?: number | null
}

export type PlansUpdateInput = Partial<Omit<Plan, 'id' | 'createdAt'>> & {
  /** Atomic single-step update — when provided together with stepId, only that row is updated. */
  stepId?: string
  stepPatch?: PlansStepPatch
}

// ─── Session stats ───────────────────────────────────────────────────────────

export interface SessionStatRow {
  sessionLocalId: string
  totalTokens: number
  totalCostUsd: number
  turnCount: number
  inProgressTokens: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
  inputCostUsd: number
  outputCostUsd: number
  cacheReadCostUsd: number
  cacheCreationCostUsd: number
}

// ─── Cost ledger ─────────────────────────────────────────────────────────────

export type UsageRangeDays = 1 | 7 | 30 | 90 | 365
export type UsageGroupBy = 'model' | 'harness' | 'project' | 'source' | 'role' | 'agency'

export interface UsageTotals {
  uncachedInput: number
  cacheRead: number
  cacheWrite: number
  output: number
  reasoning: number
  /** uncachedInput + cacheRead + cacheWrite + output (reasoning is inside output). */
  processedTokens: number
  requests: number
  costUsd: number
  /** Tokens on models with no known price; their cost is excluded from costUsd. */
  unpricedTokens: number
}

export interface UsageGroupRow {
  key: string
  label: string
  /** Set for model rows so the UI can show which harness ran it. */
  harnessId?: string
  totals: UsageTotals
  /** Model rows nested under their harness when grouping by model. */
  children?: UsageGroupRow[]
}

export interface UsageSummaryRequest {
  rangeDays: UsageRangeDays
  groupBy: UsageGroupBy
  /** null = every project, including sessions outside any project. */
  projectPath: string | null
}

export interface UsageSummary {
  window: { start: number; end: number; resolution: 'hour' | 'day' }
  totals: UsageTotals
  /** Same-length period immediately before the window; null when retention doesn't cover it. */
  previousTotals: UsageTotals | null
  groups: UsageGroupRow[]
  series: {
    buckets: number[]
    groups: Array<{ key: string; label: string; costUsd: number[]; tokens: number[] }>
  }
  /** Earliest hour actually held; later than window.start when retention or history is shorter. */
  earliestHour: number | null
  /** Before this time, history is AgentKeeper's cost ledger only (external sessions absent). */
  ledgerOnlyBefore: number | null
  retentionDays: number | null
  /** AgentKeeper sessions linked to a work item, totalled per item. */
  tasks: UsageTaskRow[]
}

export interface UsageTaskRow {
  sourceId: string
  externalRef: string
  title: string | null
  costUsd: number
  processedTokens: number
  unpricedTokens: number
  sessions: number
}

export interface DatabaseStorage {
  database: number
  images: number
  usage: number
  actions: number
  free: number
  backups: number
  wal: number
  incremental: boolean
  scheduled: boolean
  trim: boolean
}

export interface UsageRetentionInfo {
  /** null = keep forever. */
  retentionDays: number | null
  /** When set, history beyond the window is hidden and will be deleted at this time. */
  pendingPruneAfter: number | null
  /** Oldest hour still stored, including hidden history awaiting deletion. */
  earliestHour: number | null
}

export interface UsageModelDetailRequest {
  harnessId: string
  model: string
  rangeDays: UsageRangeDays
  projectPath: string | null
}

export interface UsageSessionRow {
  harnessId: string
  sessionId: string
  source: 'agentkeeper' | 'external'
  projectKey: string
  cwd: string | null
  firstTs: number
  lastTs: number
  /** This model's totals across the whole session (within retention). */
  totals: UsageTotals
  /** AgentKeeper session to open, when the session ran in AgentKeeper. */
  localSessionId: string | null
  title: string | null
}

export interface UsageModelDetail {
  totals: UsageTotals
  /** Cost split by token type at the model's rates; null when unpriced. */
  costByType: { input: number; cacheRead: number; cacheWrite: number; output: number } | null
  topProjects: Array<{ key: string; label: string; totals: UsageTotals }>
  sessions: UsageSessionRow[]
  /** Sessions active in the window beyond those listed. */
  moreSessions: number
}

export interface UsageLimitsEntry {
  harnessId: string
  harnessName: string
  /** null until the harness has been read once. */
  snapshot: HarnessLimitSnapshot | null
  refreshing: boolean
}

export type UsageLimitsRefresh = 'cached' | 'ifStale' | 'force'

export interface UsageScanStatus {
  running: boolean
  filesTotal: number
  filesDone: number
  lastScanAt: number | null
  lastError: string | null
}

export interface ModelPricing {
  input: number
  output: number
  cacheWrite5m: number
  cacheWrite1h: number
  cacheRead: number
}

/** Harness-defined; see `AvailableModel.effortLevels`. */
export type ModelEffortLevel = string

/** A model the active harness reports as runnable. The harness is the sole
 *  authority; the app never invents or cross-references this list. */
export interface AvailableModel {
  value: string
  label: string
  description?: string
  /** Provider serving the model, e.g. `anthropic` — for badges/grouping. */
  provider?: string
  /** Concrete model an alias/`default` resolves to, e.g. `claude-opus-4-8`.
   *  Lets the UI always show the real model+version, not the alias label. */
  resolvedModel?: string
  contextWindow?: number
  isCustom?: boolean
  supportsEffort?: boolean
  effortLevels?: ModelEffortLevel[]
  defaultEffort?: ModelEffortLevel
  supportsFastMode?: boolean
  supportsAutoMode?: boolean
  isDefault?: boolean
  controls?: SessionControlDescriptor[]
}

export interface HarnessModelSnapshot {
  harnessId: string
  models: AvailableModel[]
  status: 'cached' | 'refreshing' | 'ready' | 'error'
  refreshedAt: number | null
  /** Refresh errors retain the last successful models. */
  error?: string
}

/** @deprecated Use HarnessModelSnapshot. */
export type ModelsListResult = HarnessModelSnapshot

export type SetModelResult =
  | { ok: true }
  | { ok: false; reason: 'model-selection-unsupported' | 'session-running' | 'session-terminal' | 'agency-owned' | 'model-invalid' | 'session-not-found'; message: string }

// ─── Plugin management ───────────────────────────────────────────────────────

export type PluginSource = 'bundled' | 'local' | 'dev'
export type PluginStatus = 'active' | 'inactive' | 'unhealthy'

/**
 * A runtime's copy of a plugin that belongs there: `older` than
 * the package this desktop holds, `missing`, or unknown because the runtime
 * cannot be reached or predates plugins of its own.
 */
export type PluginRuntimeState = 'installed' | 'older' | 'missing' | 'unreachable' | 'unsupported'

export interface PluginAuthoritySnapshot {
  permissions: PluginPermission[]
  networkHosts: string[]
  environmentVariables: string[]
}

/** What a machine's copy of a plugin still lacks. Names settings only; values stay where they are. */
export interface PluginSetupStatus {
  /** Required settings with neither a value nor a default. */
  missingSettings: string[]
  /** Whether each secret setting is set. One that could not be checked is absent. */
  secrets: Record<string, boolean>
  /** The plugin reported that signing in failed. */
  signInFailed: boolean
}

/** Why a setting stays behind: `machine` values belong to one computer, `unknown` ones were not declared safe to copy. */
export type PluginSettingLeftOut = 'secret' | 'machine' | 'unknown'

export interface PluginSettingsOffer {
  copy: Array<{ key: string; title: string; value: string | number | boolean }>
  leftOut: Array<{ key: string; title: string; reason: PluginSettingLeftOut }>
}

export interface PluginRecord {
  id: string
  name: string
  version: string
  enabled: boolean
  source: PluginSource
  placement: PluginBackendPlacement
  /** Absent for plugins that run only in the desktop. */
  runtimeState?: PluginRuntimeState
  /** With `older`: the version this desktop can install on the runtime. */
  availableVersion?: string
  pullRequestProvider?: boolean
  /** Whether the running plugin can open pull requests. Absent from a runtime too old to say. */
  pullRequestCreate?: boolean
  status: PluginStatus
  unhealthyReason?: string
  manifest: PluginManifest
  actionRequired: boolean
  grantedAuthority: PluginAuthoritySnapshot
  /** Present only for unpacked development plugins. */
  devPath?: string
  /** Absent when this machine has no copy. */
  setup?: PluginSetupStatus
}

export interface UpdateAvailable {
  pluginId: string
  currentVersion: string
  availableVersion: string
  releaseNotes?: string
}

export interface PluginUpdateResult {
  actionRequired: boolean
  addedAuthority: PluginAuthoritySnapshot
}

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up-to-date'
  | 'error'
  | 'unsupported'

export interface AppUpdateState {
  status: AppUpdateStatus
  currentVersion: string
  availableVersion?: string
  releaseNotes?: string
  progressPercent?: number
  message?: string
}

/** How the installed CLI got onto the machine — decides who may update it. */
export type HarnessInstallSource = 'self' | 'npm' | 'pnpm' | 'bun' | 'homebrew' | 'unknown'

export interface HarnessUpdateResult {
  outcome: 'updated' | 'unchanged' | 'failed'
  fromVersion: string | null
  toVersion: string | null
  message: string
  /** Tail of the updater's combined output, for failures. */
  output: string | null
  finishedAt: number
}

export interface HarnessVersionState {
  harnessId: string
  harnessName: string
  /** `outdated` only when a newer release is known; `unknown` when the latest
   *  version can't be learned for this install. */
  status: 'missing' | 'current' | 'outdated' | 'unknown'
  activity: 'idle' | 'checking' | 'updating'
  currentVersion: string | null
  latestVersion: string | null
  source: HarnessInstallSource
  /** Real path of the resolved binary. */
  binaryPath: string | null
  /** Shell form of the update command, shown to the user. Null when the
   *  install's owner can't be determined. */
  updateCommand: string | null
  /** True when AgentKeeper can run `updateCommand` itself. */
  canUpdate: boolean
  checkedAt: number | null
  /** Why the latest version lookup failed, when it did. */
  checkError: string | null
  lastResult: HarnessUpdateResult | null
}

export interface HarnessUpdatesSnapshot {
  harnesses: HarnessVersionState[]
  /** Mirrors `AppSettings.harnessUpdateChecks`. */
  autoCheck: boolean
}

export type ApprovalStatus = 'pending' | 'allowed' | 'denied' | 'expired' | 'cancelled'
export type ApprovalDecider = 'desktop' | 'mobile' | 'policy' | 'session-grant' | 'mcp' | 'system'

export interface Approval {
  id: string
  agentLocalId: string
  sessionLocalId: string
  /** Agency role label of the asking agent, when it is not the entry point. */
  agentLabel: string | null
  request: HarnessApprovalRequest
  status: ApprovalStatus
  decidedBy: ApprovalDecider | null
  optionId: string | null
  message: string | null
  createdAt: number
  decidedAt: number | null
}

export interface ApprovalDecisionInput {
  id: string
  optionId: string
  message?: string
}

export interface ApprovalsChangedEvent {
  sessionLocalId: string
  approvalId: string
  status: ApprovalStatus
}

// ─── IPC API exposed to renderer as window.agentkeeper ──────────────────────

export type RuntimeStatusState = 'connected' | 'reconnecting' | 'restarting' | 'resynced' | 'failed'

/** Why the app stopped retrying: someone has to act before trying again helps. */
export type RuntimeFailureKind = 'identity-changed' | 'auth' | 'host-key' | 'not-installed' | 'environment-stopped' | 'runtime-older' | 'runtime-newer'

/** What connecting goes through, in order. A paired link has no `start`: the runtime is already listening. */
export type ConnectionStep = 'reach' | 'verify' | 'sign-in' | 'start' | 'handshake'

/** The last failed attempt over one route. */
export interface ConnectionProblem {
  target: string
  /** Left out when the failure does not say where it stopped. */
  step?: ConnectionStep
  failure?: RuntimeFailureKind
  error: string
}

/** Pushed to the renderer when the connection to the runtime changes. */
export interface RuntimeStatus {
  runtimeId: RuntimeId
  state: RuntimeStatusState
  /** Set when the runtime crashed or could not be reached. */
  error?: string
  failure?: RuntimeFailureKind
}

export type ProjectFolderCheck =
  | { ok: true; path: string }
  | { ok: false; path: string; error: string }

export type FolderListing =
  | {
      ok: true
      path: string
      /** Null at the top of the file system. */
      parent: string | null
      home: string
      folders: Array<{ name: string; path: string }>
      /** The folder holds more than is listed; the rest can still be typed. */
      truncated: boolean
    }
  | { ok: false; path: string; parent: string | null; error: string }

export type RuntimeInfoState = 'connecting' | 'connected' | 'reconnecting' | 'restarting' | 'failed' | 'disabled'

/** One connection of this desktop, for the UI. */
export interface RuntimeInfo {
  activeTarget?: string
  id: RuntimeId
  kind: 'local' | 'ssh' | 'https'
  /** The machine label: `This computer`, the connection's name, or `alice@host (work)`. */
  label: string
  state: RuntimeInfoState
  error?: string
  failure?: RuntimeFailureKind
  /** Routes that failed, best first. While connected, only the ones better than the route in use. */
  problems?: ConnectionProblem[]
  /** Set when the connected runtime is older than this app; `missing` is null when it is too old to say what it serves. */
  outdated?: { appVersion: string; missing: string[] | null }
  /** Connected with a link that gives less than SSH: no delegation, port forwarding, or plugins. */
  limited?: boolean
  /** Set for saved connections. */
  connection?: SavedRuntimeConnection
  runtime?: {
    instanceId?: string
    owner: string
    host: string
    profile: string
    dataDir: string
    version: string
    pid: number
    protocol: number
  }
  /** Local runtime only. `managed` is false when something other than this app started it, so quitting never stops it. */
  background?: { managed: boolean; keepRunning: boolean; keepAwake?: 'off' | 'on' | 'unavailable'; startedAt: number }
}

export interface AgentKeeperApi {
  voice: import('./voice').VoiceApi
  appUpdates: {
    getState: () => Promise<AppUpdateState>
    check: () => Promise<AppUpdateState>
    download: () => Promise<void>
    install: () => Promise<void>
    onStateChanged: (callback: (state: AppUpdateState) => void) => () => void
  }
  harnessUpdates: {
    getState: (runtimeId: RuntimeId) => Promise<HarnessUpdatesSnapshot>
    /** Re-resolves every harness, bypassing the latest-version cache. */
    check: (runtimeId: RuntimeId) => Promise<HarnessUpdatesSnapshot>
    /** Runs the install's update command; resolves when it finishes. */
    update: (runtimeId: RuntimeId, harnessId: string) => Promise<HarnessVersionState>
    onStateChanged: (callback: (snapshot: HarnessUpdatesSnapshot, runtimeId: RuntimeId) => void) => () => void
  }
  projects: {
    add: (path: string) => Promise<RecentProject>
    remove: (path: string) => Promise<void>
    rename: (oldPath: string, newName: string, renameDir: boolean) => Promise<RecentProject>
    update: (oldPath: string, name: string, sourcePath: string) => Promise<RecentProject>
    reveal: (path: string) => Promise<void>
    reorder: (runtimeId: RuntimeId, paths: string[]) => Promise<void>
    list: (runtimeId: RuntimeId) => Promise<RecentProject[]>
    /** The runtime changed its list by itself, for example after a Git remote changed. */
    onChanged: (callback: (runtimeId: RuntimeId) => void) => () => void
    getFocused: (runtimeId: RuntimeId) => Promise<RecentProject | null>
    setFocused: (scope: ProjectScope) => Promise<void>
    /** Native picker, so the folder is always on this computer. */
    pickFolder: () => Promise<string | null>
    /** Checks a typed path on the runtime's machine; `~` expands to the runtime account's home. */
    checkFolder: (path: string) => Promise<ProjectFolderCheck>
    /** Subfolders of a folder on the runtime's machine; `filter` keeps names that contain it. */
    /** Folders on one machine, for a dialog. `path` and the listing are spelled as on that machine; they are not refs. */
    browseFolders: (runtimeId: RuntimeId, path: string, filter?: string) => Promise<FolderListing>
    create: (params: CreateProjectParams) => Promise<RecentProject>
    /** Clones a repository on the runtime that owns `parentDir`, and adds it as a project. */
    clone: (params: CloneProjectParams) => Promise<RecentProject>
    getPinnedBranches: (path: string) => Promise<string[]>
    setPinnedBranches: (path: string, branches: string[]) => Promise<void>
  }
  project: {
    pick: () => Promise<RecentProject | null>
    recent: {
      list: (runtimeId: RuntimeId) => Promise<RecentProject[]>
      remove: (path: string) => Promise<void>
    }
  }
  sessions: {
    exportMarkdown: (text: string) => Promise<void>
    resumeInTerminal: (sessionId: string) => Promise<SessionTerminal>
    terminalOwners: (runtimeId: RuntimeId) => Promise<SessionTerminalOwner[]>
    resumeInChat: (sessionId: string) => Promise<void>
    searchBatch: (targets: SearchTarget[], query: string) => Promise<SearchHit[]>
    searchMessages: (projectPath: string | null, sessionId: string, query: string, harnessId?: string) => Promise<string | null>
    list: (scope: ProjectScope) => Promise<SessionSummary[]>
    read: (
      projectPath: string | null,
      sessionId: string,
      harnessId?: string,
      request?: TranscriptRequest,
    ) => Promise<SessionTranscript | null>
    /** The saved work of the subagent started by one `Agent` call, or null when there is none. */
    readSubagent: (projectPath: string | null, sessionId: string, toolUseId: string, harnessId: string) => Promise<TranscriptEvent[] | null>
    start: (params: StartSessionParams) => Promise<string>
    sendInput: (sessionId: string, text: string, attachments?: Attachment[]) => Promise<void>
    steerInput: (sessionId: string, text: string, attachments?: Attachment[]) => Promise<void>
    interrupt: (sessionId: string) => Promise<boolean>
    terminate: (sessionId: string) => Promise<void>
    onEvent: (callback: (event: LiveSessionEvent) => void) => () => void
    onStatus: (
      callback: (update: LiveSessionStatusUpdate) => void,
    ) => () => void
    /** Queued messages for a session (all of its agents), oldest first. */
    listQueued: (sessionId: string) => Promise<QueuedMessage[]>
    /** Rejects when the harness already consumed the message. */
    removeQueued: (id: string) => Promise<void>
    /** Promote a queued message to steer the active turn. */
    steerQueued: (id: string) => Promise<void>
    /** Rejects when the harness already consumed the message. */
    updateQueued: (id: string, text: string) => Promise<void>
    /** Send held messages now instead of waiting for the next message. */
    sendQueuedNow: (sessionId: string) => Promise<void>
    onQueue: (callback: (update: QueuedMessagesUpdate) => void) => () => void
    onStats: (callback: (stats: LiveSessionStats, runtimeId: RuntimeId) => void) => () => void
    onCreated: (callback: (localId: string) => void) => () => void
    onDeleted: (callback: (localId: string) => void) => () => void
    assignmentActivity: (parentId: string) => Promise<AssignmentActivity[]>
    listPersisted: (scope: ProjectScope) => Promise<Session[]>
    getByLocalId: (localId: string) => Promise<Session | null>
    resume: (localId: string) => Promise<string>
    deletePersisted: (localId: string) => Promise<void>
    touchPersisted: (localId: string) => Promise<void>
    reopen: (id: string, source?: HistoricalSessionSource) => Promise<Agent>
    contextImage: (id: string, key: string) => Promise<string>
    previewContext: (id: string, harness?: string, model?: string) => Promise<import('./session-context').ContextPreview>
    saveContext: (id: string, choice: import('./session-context').ContextChoice) => Promise<void>
    setModel: (localId: string, model: string, harnessId?: string, choice?: import('./session-context').ContextChoice) => Promise<SetModelResult>
    setEffort: (localId: string, effort: RoleEffort) => Promise<void>
    /** Change a session's reply language; agents hear about it on their next turn. */
    setResponseLanguage: (sessionLocalId: string, language: import('./session-language').ResponseLanguage) => Promise<void>
    setPermissionMode: (localId: string, mode: PermissionMode) => Promise<void>
    listUsageLimitHolds: (runtimeId: RuntimeId) => Promise<UsageLimitHold[]>
    setUsageLimitAutoContinue: (agentLocalId: string, enabled: boolean) => Promise<UsageLimitHold | null>
    continueAfterUsageLimit: (agentLocalId: string) => Promise<void>
    /** Clears a usage-limit hold or error without running anything. Takes a session or one agent. */
    dismissError: (id: string) => Promise<void>
    deleteHistorical: (projectPath: string | null, sessionId: string) => Promise<void>
    deleteAllHistorical: (scope: ProjectScope) => Promise<void>
    deleteAllPersisted: (scope: ProjectScope) => Promise<void>
    getAgents: (sessionLocalId: string) => Promise<Agent[]>
    addAgent: (sessionLocalId: string, params: AddAgentParams) => Promise<string>
    listTrackedSdkIds: (scope: ProjectScope) => Promise<string[]>
    reconnectMcp: (agentLocalId: string) => Promise<void>
    editAndRerun: (agentLocalId: string, truncateFromUuid: string, newText: string, originalText?: string | null, attachments?: Attachment[]) => Promise<void>
    undoEditAndRerun: (agentLocalId: string) => Promise<void>
    generatePrediction: (request: ComposerPredictionRequest) => Promise<ComposerPredictionResult>
    cancelPrediction: (agentLocalId: string) => Promise<void>
  }
  worktrees: {
    history: (cwd: string) => Promise<WorkspaceHistory>
    commonBase: (cwd: string, history: WorkspaceHistory) => Promise<string>
    exportWorkspace: (cwd: string, base: string) => Promise<WorkspaceTransfer>
    restoreWorkspace: (cwd: string, transfer: WorkspaceTransfer) => Promise<WorktreeInfo>
    list: (projectPath: string) => Promise<WorktreeInfo[]>
    create: (projectPath: string, options: WorktreeRequest) => Promise<WorktreeInfo & { generatedTitle?: string }>
    /** Runs worktree.removing actions first; a failure stops removal unless `ignoreCleanupFailure`. */
    remove: (projectPath: string, worktreePath: string, options?: { force?: boolean; ignoreCleanupFailure?: boolean }) => Promise<RemoveWorktreeResult>
    gitDiffStat: (worktreePath: string, baseBranch?: string) => Promise<GitDiffStatFile[]>
  }
  taskCleanup: {
    preview: (scope: CleanupScope) => Promise<CleanupPlan>
    execute: (scope: CleanupScope, options?: CleanupOptions) => Promise<CleanupReport>
    runs: (runtimeId: RuntimeId) => Promise<CleanupRunSummary[]>
    worktrees: (projectPath: string) => Promise<ManagedWorktree[]>
    onProgress: (listener: (event: CleanupProgressEvent) => void) => () => void
    offers: (runtimeId: RuntimeId) => Promise<CleanupOffer[]>
    dismissOffer: (id: string) => Promise<void>
    onOffer: (listener: (offer: CleanupOffer) => void) => () => void
  }
  roles: {
    list: (project: ProjectScope) => Promise<Role[]>
    save: (
      scope: RoleScope,
      project: ProjectScope,
      role: RoleDraft,
    ) => Promise<Role>
    remove: (scope: RoleScope, project: ProjectScope, id: string) => Promise<void>
    generate: (runtimeId: RuntimeId, prompt: string) => Promise<RolesGenerateResult>
  }
  agencies: {
    list: (project: ProjectScope) => Promise<Agency[]>
    save: (
      scope: AgencyScope,
      project: ProjectScope,
      agency: AgencyDraft,
    ) => Promise<Agency>
    remove: (
      scope: AgencyScope,
      project: ProjectScope,
      id: string,
    ) => Promise<void>
    start: (params: StartAgencyParams) => Promise<AgencyInstance>
    resume: (instanceId: string) => Promise<AgencyInstance>
    setFallbackModel: (instanceId: string, model: string) => Promise<SetModelResult>
    onScaling: (callback: (update: AgencyScalingUpdate) => void) => () => void
  }
  skills: {
    list: (projectPath: string) => Promise<Skill[]>
    install: (
      projectPath: string,
      source: string,
      scope: 'project' | 'global',
      approvals: SkillApproval[] | undefined,
      packageInstall?: import('@shared/skill-packages').SkillPackageInstall,
    ) => Promise<void>
    remove: (projectPath: string, skill: Skill) => Promise<void>
    removeMany: (projectPath: string, skills: Skill[]) => Promise<RemoveSkillsResult>
    adopt: (projectPath: string, skill: Skill) => Promise<void>
    preview: (projectPath: string, source: string) => Promise<SkillPreview[]>
    previewPackage: (projectPath: string, source: string, scope: 'project' | 'global') => Promise<import('./skill-packages').SkillPackagePreview | null>
    generate: (runtimeId: RuntimeId, prompt: string) => Promise<string>
    save: (
      projectPath: string,
      id: string,
      scope: 'project' | 'global',
      content: string,
    ) => Promise<Skill>
  }
  commands: {
    list: (projectPath: string) => Promise<SlashCommand[]>
    /** Commands and user-invocable skills the given harness can run in this project. */
    listInvocables: (project: ProjectScope, harnessId: string) => Promise<Invocable[]>
    generate: (runtimeId: RuntimeId, prompt: string) => Promise<string>
    save: (
      scope: 'project' | 'global',
      projectPath: string,
      id: string,
      body: string,
      existing?: SlashCommand,
    ) => Promise<SlashCommand>
    remove: (projectPath: string, cmd: SlashCommand) => Promise<void>
    adopt: (projectPath: string, cmd: SlashCommand) => Promise<void>
    /** Fires when command registrations or plugin contributions change. */
    onChanged: (callback: (runtimeId: RuntimeId) => void) => () => void
  }
  i18n: {
    getState: () => Promise<I18nState>
    setLocale: (locale: import('./i18n/locales').UiLocale) => Promise<I18nState>
    setRegionalFormat: (tag: string) => Promise<I18nState>
    relaunch: () => Promise<void>
    onChanged: (callback: (state: I18nState) => void) => () => void
  }
  settings: {
    /** Settings of this desktop. */
    get: () => Promise<ClientSettings>
    set: (partial: Partial<ClientSettings>) => Promise<ClientSettings>
    /** Settings a runtime owns; each runtime has its own. */
    getRuntime: (runtimeId: RuntimeId) => Promise<RuntimeSettings>
    setRuntime: (runtimeId: RuntimeId, partial: Partial<RuntimeSettings>) => Promise<RuntimeSettings>
    stepFontSize: (step: 1 | -1 | 'reset') => Promise<void>
    /** Fires when the main process changes uiFontSize (View menu zoom, Ctrl/Cmd+scroll). */
    onUiFontSizeChanged: (callback: (size: number) => void) => () => void
    /** A runtime's settings changed outside this window: another client, or the runtime itself. */
    onChanged: (callback: (runtimeId: RuntimeId) => void) => () => void
  }
  notifications: {
    trigger: (sessionLocalId: string, sessionTitle: string, reason: import('./notifications').NotificationReason, silent: boolean) => Promise<void>
    setBadge: (count: number) => Promise<void>
    onNavigate: (callback: (sessionLocalId: string) => void) => () => void
  }
  reset: {
    execute: (runtimeId: RuntimeId, request: ResetRequest) => Promise<ResetResult>
  }
  plugins: {
    /** Each machine has its own plugins; `list` adds the ones this desktop runs itself. */
    getConfig: (runtimeId: RuntimeId, pluginId: string) => Promise<unknown>
    setConfig: (runtimeId: RuntimeId, pluginId: string, config: unknown) => Promise<void>
    /** Write-only: `list` says whether a secret is set, and nothing returns its value. Null removes it. */
    setSecret: (runtimeId: RuntimeId, pluginId: string, key: string, value: string | null) => Promise<void>
    /** Which of this computer's settings could be copied to a server that has none yet. */
    getSettingsOffer: (runtimeId: RuntimeId, pluginId: string) => Promise<PluginSettingsOffer>
    /** Copies the named settings, skipping any that are no longer on offer. */
    copySettings: (runtimeId: RuntimeId, pluginId: string, keys: string[]) => Promise<void>
    /** `runtimeId` is null for a plugin this desktop runs itself. */
    onEvent: (handler: (event: string, payload: unknown, runtimeId: RuntimeId | null) => void) => () => void
    /** Fires when the OS asks the app to open a .akp file (macOS open-file / Win second-instance). */
    onOpenFile: (handler: (filePath: string) => void) => () => void
    /** Fires when a plugin host contributes a UI element to a named slot. */
    replayUiContributions: () => Promise<void>
    onUiContribution: (handler: (data: { pluginId: string; slot: string; contribution: unknown }, runtimeId: RuntimeId | null) => void) => () => void
    list: (runtimeId: RuntimeId) => Promise<PluginRecord[]>
    pickAkpFile: () => Promise<string | null>
    prepareAkpInstall: (runtimeId: RuntimeId, opts: { filePath?: string; manifestUrl?: string }) => Promise<{ manifest: PluginManifest; token: string }>
    /** Reviews a plugin this desktop holds for a runtime that lacks it or has an older version. */
    prepareRuntimeInstall: (runtimeId: RuntimeId, pluginId: string) => Promise<{ manifest: PluginManifest; token: string }>
    confirmAkpInstall: (token: string) => Promise<void>
    cancelAkpInstall: (token: string) => Promise<void>
    getDeveloperMode: () => Promise<boolean>
    setDeveloperMode: (enabled: boolean) => Promise<boolean>
    loadDev: (dirPath?: string) => Promise<{ manifest: PluginManifest; token: string } | null>
    unloadDev: (pluginId: string) => Promise<void>
    uninstall: (runtimeId: RuntimeId, pluginId: string) => Promise<void>
    enable: (runtimeId: RuntimeId, pluginId: string) => Promise<void>
    approvePermissions: (runtimeId: RuntimeId, pluginId: string) => Promise<void>
    disable: (runtimeId: RuntimeId, pluginId: string) => Promise<void>
    checkUpdates: (runtimeId: RuntimeId) => Promise<UpdateAvailable[]>
    update: (runtimeId: RuntimeId, pluginId: string) => Promise<PluginUpdateResult>
    invoke: (runtimeId: RuntimeId, pluginId: string, commandId: string, args?: unknown) => Promise<unknown>
    getRendererBundle: (runtimeId: RuntimeId, pluginId: string, viewId: string) => Promise<{ script: string }>
  }
  workItems: {
    list: (runtimeId: RuntimeId, sourceId?: string) => Promise<WorkItem[]>
    get: (runtimeId: RuntimeId, reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>) => Promise<WorkItem | undefined>
    updateStatus: (runtimeId: RuntimeId, reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>, status: WorkItemStatus) => Promise<void>
    getTransitions: (runtimeId: RuntimeId, reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>) => Promise<IssueTransition[]>
    transition: (runtimeId: RuntimeId, reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>, name: string) => Promise<void>
    create: (runtimeId: RuntimeId, sourceId: string, params: WorkItemCreateParams) => Promise<WorkItem>
  }
  remotes: {
    detect: (projectPath: string) => Promise<RemoteSource[]>
  }
  dialog: {
    openFiles: () => Promise<Attachment[]>
  }
  reviewNotes: {
    list: (session: string) => Promise<ReviewNote[]>
    add: (note: NewReviewNote) => Promise<ReviewNote>
    status: (session: string, id: string, status: ReviewNote['status']) => Promise<void>
    compose: (session: string, ids: string[]) => Promise<string>
  }
  diffs: {
    revert: (worktree: string, agent: string, turn: number) => Promise<{ undoTurn: number }>
    get: (worktree: string, source: DiffSource) => Promise<DiffResult>
    turns: (worktree: string) => Promise<TurnSnapshot[]>
    commits: (worktree: string, limit?: number) => Promise<DiffCommit[]>
  }
  git: {
    getBranch: (projectPath: string) => Promise<string | null>
    getStatus: (projectPath: string) => Promise<GitStatus>
    stageFiles: (projectPath: string, files: string[]) => Promise<void>
    unstageFiles: (projectPath: string, files: string[]) => Promise<void>
    commit: (projectPath: string, message: string) => Promise<void>
    push: (projectPath: string) => Promise<string>
    pull: (projectPath: string) => Promise<string>
    createBranch: (projectPath: string, branchName: string) => Promise<void>
    listBranches: (projectPath: string) => Promise<BranchInfo[]>
    isRepo: (projectPath: string) => Promise<boolean>
    switchBranch: (projectPath: string, name: string, opts?: SwitchBranchOptions) => Promise<SwitchResult>
    switchBranchCreate: (projectPath: string, name: string, from?: string) => Promise<SwitchResult>
    suggestCommits: (projectPath: string) => Promise<CommitSuggestion>
    pullRequestContext: (worktree: string) => Promise<PullRequestContext>
    /** Pushes `branch` under its own name, never by force, and refuses when the worktree has moved to another branch. */
    pushForPullRequest: (worktree: string, branch: string, baseBranch: string, provider: string) => Promise<PushedBranch>
    suggestPullRequest: (worktree: string, sessionLocalId: string, baseBranch: string) => Promise<PullRequestSuggestion>
    onStatusChanged: (cb: (event: GitStatusChangedEvent) => void) => () => void
    onBranchChanged: (cb: (event: GitBranchChangedEvent) => void) => () => void
  }
  fs: {
    listDirectory: (dirPath: string) => Promise<FsEntry[]>
    /** Reads a file for display. `filePath` is absolute or relative to `rootPath`, a registered project or worktree. */
    readFile: (rootPath: string, filePath: string) => Promise<FileContent>
    /** Fuzzy file search under a registered project or worktree; respects .gitignore. */
    searchFiles: (rootPath: string, query: string, limit?: number) => Promise<FileSearchResult[]>
    watchStart: (projectPath: string) => Promise<void>
    watchStop: (projectPath: string) => Promise<void>
    onChanged: (cb: (event: FsChangedEvent) => void) => () => void
  }
  plans: {
    list: (projectPath: string) => Promise<Plan[]>
    get: (projectPath: string, id: string) => Promise<Plan | null>
    create: (projectPath: string, data: PlansCreateInput) => Promise<Plan>
    update: (projectPath: string, id: string, patch: PlansUpdateInput) => Promise<Plan | null>
    delete: (projectPath: string, id: string) => Promise<boolean>
    onUpdated: (cb: (data: { projectPath: string; id: string }) => void) => () => void
    listJobs: (projectPath: string, planId: string) => Promise<PlanJob[]>
    linkSession: (projectPath: string, planId: string, sessionLocalId: string, stepId?: string | null) => Promise<void>
  }
  policy: {
    get: (scope: 'global' | 'project', project: ProjectScope) => Promise<PolicyFileState>
    save: (scope: 'global' | 'project', project: ProjectScope, rules: PolicyRule[]) => Promise<PolicyFileState>
    addRule: (scope: 'global' | 'project', project: ProjectScope, rule: PolicyRule) => Promise<PolicyFileState>
    test: (command: string, project: ProjectScope, roleId?: string | null) => Promise<PolicyTestResult>
  }
  workflows: {
    inspect: (projectPath: string) => Promise<WorkflowOverview>
    /** Turns automatic runs of one reviewed file on, or off with null. */
    configure: (projectPath: string, id: string, options: WorkflowApproval | null) => Promise<void>
    /** Gates of every project on one runtime that wait for an answer. */
    gates: (runtimeId: RuntimeId) => Promise<WorkflowGate[]>
    decide: (runId: string, stepId: string, attempt: number, approved: boolean) => Promise<boolean>
    cancel: (runId: string) => Promise<boolean>
    start: (projectPath: string, id: string, inputs: Record<string, unknown>, parentSessionId?: string) => Promise<string>
  }
  projectActions: {
    get: (projectPath: string) => Promise<ProjectActionsState>
    saveFile: (projectPath: string, file: 'project' | 'local', text: string) => Promise<SaveProjectConfigResult>
    /** `hash` is the one the user reviewed; a mismatch leaves the project untrusted. */
    trust: (projectPath: string, hash: string) => Promise<ProjectActionsState>
    revokeTrust: (projectPath: string) => Promise<ProjectActionsState>
    run: (input: RunProjectActionInput) => Promise<RunProjectActionResult>
    cancel: (runId: string) => Promise<boolean>
    listRuns: (filter: { projectPath?: string; worktreePath?: string; limit?: number }) => Promise<ActionRun[]>
    onRunChanged: (cb: (run: ActionRun) => void) => () => void
    onOutput: (cb: (event: ActionRunOutputEvent) => void) => () => void
    onNotice: (cb: (notice: ProjectActionNotice) => void) => () => void
  }
  environments: {
    list: (runtimeId: RuntimeId) => Promise<EnvironmentInfo[]>
    /** Resolves once the record exists; creation continues and is reported through `onChanged`. */
    create: (input: CreateEnvironmentInput) => Promise<EnvironmentInfo>
    /** Asks the provider for the state, and finishes setup that an interruption left undone. */
    check: (id: string) => Promise<EnvironmentInfo>
    cancel: (id: string) => Promise<boolean>
    suspend: (id: string) => Promise<EnvironmentInfo>
    resume: (id: string) => Promise<EnvironmentInfo>
    /** Adds a saved connection to the environment beside the others, or turns its existing one on. */
    connect: (id: string) => Promise<RuntimeInfo>
    previewDestroy: (id: string) => Promise<EnvironmentDestroyPreview>
    destroy: (id: string, confirmation: string) => Promise<EnvironmentDestroyResult>
    /** Drops the record of an environment whose destruction was verified. */
    forget: (id: string) => Promise<void>
    /** Resources the recipe's provider still has that this runtime has no record of. */
    findOrphans: (projectPath: string, recipeId: string) => Promise<EnvironmentInfo[]>
    onChanged: (cb: (environments: EnvironmentInfo[], runtimeId: RuntimeId) => void) => () => void
  }
  browser: {
    list: (sessionLocalId: string) => Promise<BrowserTab[]>
    /** `url` is address-bar text; main applies the navigation policy. */
    open: (input: { sessionLocalId: string; projectPath: string | null; url: string; agent?: boolean }) => Promise<BrowserTab>
    navigate: (tabId: string, url: string) => Promise<void>
    close: (tabId: string) => Promise<void>
    command: (tabId: string, command: BrowserCommand) => Promise<void>
    find: (tabId: string, text: string, options?: { forward?: boolean; next?: boolean }) => Promise<void>
    /** Opens a port the tab's page was refused (`blockedPorts`), then reloads. */
    allowPort: (tabId: string, port: number) => Promise<void>
    /** Ports of one server's machine that are reachable from this computer. Empty for the local runtime. */
    forwards: (runtimeId: RuntimeId) => Promise<ForwardedPort[]>
    forwardPort: (runtimeId: RuntimeId, port: number) => Promise<ForwardedPort>
    stopForward: (runtimeId: RuntimeId, port: number) => Promise<void>
    onForwardsChanged: (cb: (event: ForwardsChanged) => void) => () => void
    /** Tells main which page is on screen; only that one may ask for permissions. */
    show: (tabId: string | string[] | null) => Promise<void>
    /** Pages of every session, for the layer that mounts them. */
    pages: () => Promise<BrowserPage[]>
    /** Main waits for `agentClickNoted` before the click goes ahead. */
    onAgentClick: (cb: (event: BrowserAgentClick) => void) => () => void
    agentClickNoted: (tabId: string) => Promise<void>
    onPages: (cb: (pages: BrowserPage[]) => void) => () => void
    screenshot: (tabId: string) => Promise<string>
    /** Resolves with null when the user cancels. */
    pickElement: (tabId: string) => Promise<PickedElement | null>
    cancelPick: (tabId: string) => Promise<void>
    onChanged: (cb: (event: BrowserTabsChanged) => void) => () => void
    onFound: (cb: (event: BrowserFindResult) => void) => () => void
    onShortcut: (cb: (event: BrowserShortcut) => void) => () => void
  }
  links: {
    /** Applies the user's link rules. Main opens external targets itself. */
    open: (input: OpenLinkInput) => Promise<'in-app' | 'handled'>
    /** `runtimeId` is the machine the link came from, where its `localhost` is. */
    openExternal: (runtimeId: RuntimeId, url: string) => Promise<void>
    /** Main routed a link of no particular machine in-app; the renderer knows which session to use. */
    onOpenInApp: (cb: (url: string) => void) => () => void
  }
  machineLinks: {
    request: (request: MachineLinkRequest) => Promise<MachineLinkResponse>
  }
  runtime: {
    /** Every connection, `local` first. */
    list: () => Promise<RuntimeInfo[]>
    onChanged: (cb: (runtimes: RuntimeInfo[]) => void) => () => void
    onStatus: (cb: (status: RuntimeStatus) => void) => () => void
    /** Saves a connection and starts it. Other connections are not affected. */
    add: (input: SshConnectionInput) => Promise<RuntimeInfo>
    /** Edits a saved connection; only a changed target, profile, or command reconnects it. */
    update: (runtimeId: RuntimeId, input: SshConnectionInput) => Promise<RuntimeInfo>
    /** Disconnects and forgets a saved connection. Agents on that machine keep running. */
    remove: (runtimeId: RuntimeId) => Promise<void>
    /** Keeps a saved connection but stops or starts using it. */
    setEnabled: (runtimeId: RuntimeId, enabled: boolean) => Promise<RuntimeInfo>
    /** Someone is reading or typing in a session of that runtime, which keeps a disposable environment from suspending. */
    reportUse: (runtimeId: RuntimeId) => Promise<void>
    /** Connects one runtime again now, after a failure or instead of waiting for its next automatic attempt. */
    reconnect: (runtimeId: RuntimeId) => Promise<void>
    /** Quits the app and stops this computer's runtime even when it is set to keep running. */
    quitAndStop: () => Promise<void>
  }
  approvals: {
    list: (runtimeId: RuntimeId, filter?: { sessionLocalId?: string }) => Promise<Approval[]>
    decide: (input: ApprovalDecisionInput) => Promise<Approval | null>
    onChanged: (cb: (event: ApprovalsChangedEvent) => void) => () => void
  }
  progress: {
    forSession: (sessionLocalId: string) => Promise<SessionActivity>
    onUpdated: (cb: (data: ProgressUpdatedEvent) => void) => () => void
  }
  usage: {
    storage: (runtimeId: RuntimeId, action: 'inspect' | 'reclaim' | 'trim' | 'keep') => Promise<DatabaseStorage>
    getSummary: (runtimeId: RuntimeId, request: UsageSummaryRequest) => Promise<UsageSummary>
    getScanStatus: (runtimeId: RuntimeId) => Promise<UsageScanStatus>
    /** Starts an incremental transcript scan; resolves when it finishes. */
    rescan: (runtimeId: RuntimeId) => Promise<UsageScanStatus>
    onScanProgress: (cb: (status: UsageScanStatus, runtimeId: RuntimeId) => void) => () => void
    getRetention: (runtimeId: RuntimeId) => Promise<UsageRetentionInfo>
    getModelDetail: (runtimeId: RuntimeId, request: UsageModelDetailRequest) => Promise<UsageModelDetail>
    /** 'cached' never spawns a harness; 'ifStale' refreshes old readings in the
     *  background; 'force' waits for fresh readings. */
    getLimits: (runtimeId: RuntimeId, refresh: UsageLimitsRefresh) => Promise<UsageLimitsEntry[]>
    onLimitsChanged: (cb: (entries: UsageLimitsEntry[], runtimeId: RuntimeId) => void) => () => void
    /** Lowering starts a grace period before deletion; raising cancels it and re-reads transcripts. */
    setRetention: (runtimeId: RuntimeId, days: number | null) => Promise<UsageRetentionInfo>
  }
  pricing: {
    getTable: (runtimeId: RuntimeId) => Promise<Record<string, ModelPricing>>
    refresh: (runtimeId: RuntimeId) => Promise<Record<string, ModelPricing>>
  }
  models: {
    list: (runtimeId: RuntimeId, harnessId?: string) => Promise<ModelsListResult>
    refresh: (runtimeId: RuntimeId, harnessId?: string) => Promise<ModelsListResult>
    onChanged: (callback: (snapshot: HarnessModelSnapshot, runtimeId: RuntimeId) => void) => () => void
  }
  drafts: {
    get: (sessionLocalId: string) => Promise<DraftRecord>
    set: (sessionLocalId: string, text: string, attachments: Attachment[]) => Promise<void>
    clear: (sessionLocalId: string) => Promise<void>
  }
  stats: {
    getAll: (runtimeId: RuntimeId) => Promise<SessionStatRow[]>
    upsert: (sessionLocalId: string, totalTokens: number, totalCostUsd: number, turnCount: number, inProgressTokens: number) => Promise<void>
    importLegacy: (runtimeId: RuntimeId, entries: SessionStatRow[]) => Promise<void>
  }
  terminal: {
    create: (cwd: string) => Promise<string>
    attach: (id: string) => Promise<string>
    sendInput: (id: string, data: string) => Promise<void>
    resize: (id: string, cols: number, rows: number) => Promise<void>
    destroy: (id: string) => Promise<void>
    kill: (id: string) => Promise<void>
    onData: (handler: (id: string, data: string) => void) => () => void
  }
  harness: {
    list: (runtimeId: RuntimeId) => Promise<HarnessInfo[]>
    getActive: (runtimeId: RuntimeId) => Promise<HarnessInfo>
    setActive: (runtimeId: RuntimeId, id: string) => Promise<void>
    /** Auth/availability diagnostics for every registered harness. */
    auth: (runtimeId: RuntimeId) => Promise<HarnessAuthInfo[]>
    getConfiguration: (runtimeId: RuntimeId, id: string) => Promise<HarnessConfigurationState>
    setConfiguration: (runtimeId: RuntimeId, id: string, values: Record<string, string | boolean>) => Promise<void>
    setSecret: (runtimeId: RuntimeId, id: string, fieldId: string, value: string) => Promise<void>
    deleteSecret: (runtimeId: RuntimeId, id: string, fieldId: string) => Promise<void>
    authenticate: (runtimeId: RuntimeId, id: string) => Promise<string>
  }
  remote: {
    getState: (runtimeId: RuntimeId) => Promise<RemoteAccessState>
    /** Saves one endpoint's settings and restarts it when they changed. */
    configure: (runtimeId: RuntimeId, client: RemoteClient, settings: RemoteEndpointSettings) => Promise<RemoteAccessState>
    /** Uses the relay a link from `agentkeeperd relay serve` names; null stops using one. */
    setRelay: (runtimeId: RuntimeId, link: string | null) => Promise<RemoteAccessState>
    /** Invalidates every pinned device; they must pair again. */
    regenerateCertificate: (runtimeId: RuntimeId) => Promise<RemoteAccessState>
    listTokens: (runtimeId: RuntimeId) => Promise<RemoteToken[]>
    issueToken: (runtimeId: RuntimeId, input: IssueRemoteTokenInput) => Promise<IssuedRemoteToken>
    revokeToken: (runtimeId: RuntimeId, id: string) => Promise<void>
    /** A one-time offer for a device to act on this runtime. */
    createPairingCode: (runtimeId: RuntimeId, input: CreatePairingCodeInput) => Promise<PairingCode>
    cancelPairingCode: (runtimeId: RuntimeId, id: string) => Promise<void>
    listDevices: (runtimeId: RuntimeId) => Promise<RemoteDevice[]>
    /** Closes the device's connections; false when it was already gone. */
    revokeDevice: (runtimeId: RuntimeId, id: string) => Promise<boolean>
    listAudit: (runtimeId: RuntimeId, limit?: number) => Promise<RemoteAuditEntry[]>
    /** Native picker for a PEM file; null when cancelled. */
    choosePemFile: () => Promise<string | null>
  }
  /** Only present in development builds (`!app.isPackaged`). */
  dev?: {
    runMigrations: (runtimeId: RuntimeId) => Promise<{ applied: number }>
  }
}

export const IPC_CHANNELS = {
  appUpdatesGetState: 'appUpdates:getState',
  appUpdatesCheck: 'appUpdates:check',
  appUpdatesDownload: 'appUpdates:download',
  appUpdatesInstall: 'appUpdates:install',
  appUpdatesStateChanged: 'appUpdates:stateChanged',
  harnessUpdatesGetState: 'harnessUpdates:getState',
  harnessUpdatesCheck: 'harnessUpdates:check',
  harnessUpdatesRun: 'harnessUpdates:run',
  harnessUpdatesStateChanged: 'harnessUpdates:stateChanged',
  projectsAdd: 'projects:add',
  projectsRemove: 'projects:remove',
  projectsList: 'projects:list',
  projectsGetFocused: 'projects:getFocused',
  projectsSetFocused: 'projects:setFocused',
  projectsPickFolder: 'projects:pickFolder',
  projectsCheckFolder: 'projects:check-folder',
  projectsBrowseFolders: 'projects:browse-folders',
  projectsCreate: 'projects:create',
  projectsClone: 'projects:clone',
  projectsRename: 'projects:rename',
  projectsUpdate: 'projects:update',
  projectsReveal: 'projects:reveal',
  projectsReorder: 'projects:reorder',
  projectsGetPinnedBranches: 'projects:getPinnedBranches',
  projectsSetPinnedBranches: 'projects:setPinnedBranches',
  projectPick: 'project:pick',
  projectRecentList: 'project:recent:list',
  projectRecentRemove: 'project:recent:remove',
  sessionsSearchBatch: 'sessions:searchBatch',
  sessionsSearchMessages: 'sessions:searchMessages',
  sessionsList: 'sessions:list',
  sessionsRead: 'sessions:read',
  sessionsReadSubagent: 'sessions:readSubagent',
  sessionStart: 'session:start',
  sessionInput: 'session:input',
  sessionSteerInput: 'session:steer-input',
  sessionInterrupt: 'session:interrupt',
  sessionTerminate: 'session:terminate',
  sessionEvent: 'session:event',
  sessionQueue: 'session:queue',
  sessionListQueued: 'session:list-queued',
  sessionRemoveQueued: 'session:remove-queued',
  sessionSteerQueued: 'session:steer-queued',
  sessionUpdateQueued: 'session:update-queued',
  sessionSendQueuedNow: 'session:send-queued-now',
  sessionStatus: 'session:status',
  sessionStats: 'session:stats',
  sessionCreated: 'session:created',
  sessionDeleted: 'session:deleted',
  worktreesHistory: 'worktrees:history',
  worktreesCommonBase: 'worktrees:commonBase',
  worktreesExportWorkspace: 'worktrees:exportWorkspace',
  worktreesRestoreWorkspace: 'worktrees:restoreWorkspace',
  worktreesList: 'worktrees:list',
  worktreesCreate: 'worktrees:create',
  worktreesRemove: 'worktrees:remove',
  worktreesGitDiffStat: 'worktrees:gitDiffStat',
  taskCleanupPreview: 'task-cleanup:preview',
  taskCleanupExecute: 'task-cleanup:execute',
  taskCleanupRuns: 'task-cleanup:runs',
  taskCleanupWorktrees: 'task-cleanup:worktrees',
  taskCleanupProgress: 'task-cleanup:progress',
  taskCleanupOffer: 'task-cleanup:offer',
  taskCleanupOffers: 'task-cleanup:offers',
  taskCleanupDismissOffer: 'task-cleanup:dismiss-offer',
  rolesList: 'roles:list',
  rolesSave: 'roles:save',
  rolesRemove: 'roles:remove',
  rolesGenerate: 'roles:generate',
  agenciesList: 'agencies:list',
  agenciesSave: 'agencies:save',
  agenciesRemove: 'agencies:remove',
  agenciesStart: 'agencies:start',
  skillsList: 'skills:list',
  skillsInstall: 'skills:install-reviewed',
  skillsRemove: 'skills:remove',
  skillsRemoveMany: 'skills:remove-many',
  skillsAdopt: 'skills:adopt',
  skillsPreview: 'skills:preview-isolated',
  skillsPreviewPackage: 'skills:preview-package-reviewed',
  skillsGenerate: 'skills:generate',
  skillsSave: 'skills:save',
  commandsList: 'commands:list',
  commandsListInvocables: 'commands:listInvocables',
  commandsGenerate: 'commands:generate',
  commandsSave: 'commands:save',
  commandsRemove: 'commands:remove',
  commandsAdopt: 'commands:adopt',
  commandsChanged: 'commands:changed',
  projectsChanged: 'projects:changed',
  i18nGetState: 'i18n:getState',
  i18nSetLocale: 'i18n:setLocale',
  i18nSetRegionalFormat: 'i18n:setRegionalFormat',
  i18nRelaunch: 'i18n:relaunch',
  i18nChanged: 'i18n:changed',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  settingsGetRuntime: 'settings:get-runtime',
  settingsSetRuntime: 'settings:set-runtime',
  settingsStepFontSize: 'settings:step-font-size',
  settingsUiFontSizeChanged: 'settings:uiFontSizeChanged',
  resetExecute: 'reset:execute',
  workItemsList: 'workItems:list',
  workItemsGet: 'workItems:get',
  workItemsUpdateStatus: 'workItems:updateStatus',
  workItemsGetTransitions: 'workItems:getTransitions',
  workItemsTransition: 'workItems:transition',
  workItemsCreate: 'workItems:create',
  pluginsConfigGet: 'plugins:config:get',
  pluginsConfigSet: 'plugins:config:set',
  pluginsSecretSet: 'plugins:secret:set',
  pluginsSettingsOffer: 'plugins:settings:offer',
  pluginsSettingsCopy: 'plugins:settings:copy',
  pluginEvent: 'plugin:event',
  pluginsList: 'plugins:list',
  pluginsReplayUi: 'plugins:replay-ui',
  pluginsPickAkpFile: 'plugins:pickAkpFile',
  pluginsPrepareAkpInstall: 'plugins:prepareAkpInstall',
  pluginsPrepareRuntimeInstall: 'plugins:prepareRuntimeInstall',
  pluginsConfirmAkpInstall: 'plugins:confirmAkpInstall',
  pluginsCancelAkpInstall: 'plugins:cancelAkpInstall',
  pluginsLoadDev: 'plugins:loadDev',
  pluginsDeveloperModeGet: 'plugins:developerMode:get',
  pluginsDeveloperModeSet: 'plugins:developerMode:set',
  pluginsUnloadDev: 'plugins:unloadDev',
  pluginsUninstall: 'plugins:uninstall',
  pluginsEnable: 'plugins:enable',
  pluginsApprovePermissions: 'plugins:approvePermissions',
  pluginsDisable: 'plugins:disable',
  pluginsCheckUpdates: 'plugins:checkUpdates',
  pluginsUpdate: 'plugins:update',
  pluginsInvoke: 'plugins:invoke',
  pluginsGetRendererBundle: 'plugins:getRendererBundle',
  remotesDetect: 'remotes:detect',
  sessionsAssignmentActivity: 'sessions:assignmentActivity',
  sessionsListPersisted: 'sessions:listPersisted',
  sessionsGetByLocalId: 'sessions:getByLocalId',
  sessionsResume: 'sessions:resume',
  sessionsExportMarkdown: 'sessions:exportMarkdown',
  sessionsResumeInTerminal: 'sessions:resumeInTerminal',
  sessionsTerminalOwners: 'sessions:terminalOwners',
  sessionsResumeInChat: 'sessions:resumeInChat',
  sessionsDeletePersisted: 'sessions:deletePersisted',
  sessionsTouchPersisted: 'sessions:touchPersisted',
  modelsList: 'models:list',
  modelsRefresh: 'models:refresh',
  modelsChanged: 'models:changed',
  sessionsReopen: 'sessions:reopen',
  sessionsContextImage: 'sessions:contextImage',
  sessionsPreviewContext: 'sessions:previewContext',
  sessionsSaveContext: 'sessions:saveContext',
  sessionsSetModel: 'sessions:setModel',
  sessionsSetEffort: 'sessions:setEffort',
  sessionsSetResponseLanguage: 'sessions:setResponseLanguage',
  sessionsSetPermissionMode: 'sessions:setPermissionMode',
  sessionsListUsageLimitHolds: 'sessions:listUsageLimitHolds',
  sessionsSetUsageLimitAutoContinue: 'sessions:setUsageLimitAutoContinue',
  sessionsContinueAfterUsageLimit: 'sessions:continueAfterUsageLimit',
  sessionsDismissError: 'sessions:dismissError',
  sessionsDeleteHistorical: 'sessions:deleteHistorical',
  sessionsDeleteAllHistorical: 'sessions:deleteAllHistorical',
  sessionsDeleteAllPersisted: 'sessions:deleteAllPersisted',
  sessionsGetAgents: 'sessions:getAgents',
  sessionsAddAgent: 'sessions:addAgent',
  sessionsListTrackedSdkIds: 'sessions:listTrackedSdkIds',
  sessionsReconnectMcp: 'sessions:reconnectMcp',
  sessionsEditAndRerun: 'sessions:editAndRerun',
  sessionsUndoEditAndRerun: 'sessions:undoEditAndRerun',
  sessionsGeneratePrediction: 'sessions:generatePrediction',
  sessionsCancelPrediction: 'sessions:cancelPrediction',
  agenciesResume: 'agencies:resume',
  agenciesSetFallbackModel: 'agencies:setFallbackModel',
  agencyScaling: 'agencies:scaling',
  dialogOpenFiles: 'dialog:openFiles',
  reviewNotesList: 'reviewNotes:list',
  reviewNotesAdd: 'reviewNotes:add',
  reviewNotesStatus: 'reviewNotes:status',
  reviewNotesCompose: 'reviewNotes:compose',
  diffsRevert: 'diffs:revert',
  diffsGet: 'diffs:get',
  diffsTurns: 'diffs:turns',
  diffsCommits: 'diffs:commits',
  gitGetBranch: 'git:getBranch',
  gitGetStatus: 'git:getStatus',
  gitStageFiles: 'git:stageFiles',
  gitUnstageFiles: 'git:unstageFiles',
  gitCommit: 'git:commit',
  gitPush: 'git:push',
  gitPull: 'git:pull',
  gitCreateBranch: 'git:createBranch',
  gitListBranches: 'git:listBranches',
  gitIsRepo: 'git:isRepo',
  gitSwitchBranch: 'git:switchBranch',
  gitSwitchBranchCreate: 'git:switchBranchCreate',
  gitSuggestCommits: 'git:suggestCommits',
  gitPullRequestContext: 'git:pullRequestContext',
  gitPushForPullRequest: 'git:pushForPullRequest',
  gitSuggestPullRequest: 'git:suggestPullRequest',
  fsListDirectory: 'fs:listDirectory',
  fsReadFile: 'fs:readFile',
  fsSearchFiles: 'fs:searchFiles',
  fsWatchStart: 'fs:watchStart',
  fsWatchStop: 'fs:watchStop',
  gitStatusChanged: 'git:statusChanged',
  gitBranchChanged: 'git:branchChanged',
  fsChanged: 'fs:changed',
  plansList: 'plans:list',
  plansGet: 'plans:get',
  plansCreate: 'plans:create',
  plansUpdate: 'plans:update',
  plansDelete: 'plans:delete',
  planUpdated: 'plan:updated',
  plansListJobs: 'plans:listJobs',
  plansLinkSession: 'plans:linkSession',
  progressForSession: 'progress:forSession',
  policyGet: 'policy:get',
  policySave: 'policy:save',
  policyAddRule: 'policy:add-rule',
  policyTest: 'policy:test',
  workflowsStart: 'workflows:start',
  workflowsInspect: 'workflows:inspect',
  workflowsConfigure: 'workflows:configure',
  workflowsGates: 'workflows:gates',
  workflowsDecide: 'workflows:decide',
  workflowsCancel: 'workflows:cancel',
  projectActionsGet: 'project-actions:get',
  projectActionsSaveFile: 'project-actions:save-file',
  projectActionsTrust: 'project-actions:trust',
  projectActionsRevokeTrust: 'project-actions:revoke-trust',
  projectActionsRun: 'project-actions:run',
  projectActionsCancel: 'project-actions:cancel',
  projectActionsListRuns: 'project-actions:list-runs',
  projectActionsRunChanged: 'project-actions:run-changed',
  projectActionsOutput: 'project-actions:output',
  projectActionsNotice: 'project-actions:notice',
  environmentsList: 'environments:list',
  environmentsCreate: 'environments:create',
  environmentsCheck: 'environments:check',
  environmentsCancel: 'environments:cancel',
  environmentsSuspend: 'environments:suspend',
  environmentsResume: 'environments:resume',
  environmentsConnect: 'environments:connect',
  environmentsPreviewDestroy: 'environments:preview-destroy',
  environmentsDestroy: 'environments:destroy',
  environmentsForget: 'environments:forget',
  environmentsFindOrphans: 'environments:find-orphans',
  environmentsChanged: 'environments:changed',
  browserList: 'browser:list',
  browserOpen: 'browser:open',
  browserNavigate: 'browser:navigate',
  browserClose: 'browser:close',
  browserCommand: 'browser:command',
  browserAllowPort: 'browser:allow-port',
  browserForwards: 'browser:forwards',
  browserForwardPort: 'browser:forward-port',
  browserStopForward: 'browser:stop-forward',
  browserForwardsChanged: 'browser:forwards-changed',
  browserFind: 'browser:find',
  browserShow: 'browser:show',
  browserAgentClick: 'browser:agent-click',
  browserAgentClickNoted: 'browser:agent-click-noted',
  browserPages: 'browser:pages',
  browserPagesChanged: 'browser:pages-changed',
  browserScreenshot: 'browser:screenshot',
  browserPickElement: 'browser:pick-element',
  browserCancelPick: 'browser:cancel-pick',
  browserChanged: 'browser:changed',
  browserFound: 'browser:found',
  browserShortcut: 'browser:shortcut',
  linksOpen: 'links:open',
  linksOpenExternal: 'links:open-external',
  linksOpenInApp: 'links:open-in-app',
  approvalsList: 'approvals:list',
  approvalsDecide: 'approvals:decide',
  approvalsChanged: 'approvals:changed',
  runtimeStatus: 'runtime:status',
  machineLinksRequest: 'machineLinks:request',
  runtimesList: 'runtime:list',
  runtimesChanged: 'runtime:changed',
  runtimesAdd: 'runtime:add',
  runtimesUpdate: 'runtime:update',
  runtimesRemove: 'runtime:remove',
  runtimesSetEnabled: 'runtime:set-enabled',
  runtimesReconnect: 'runtime:reconnect',
  runtimesQuitAndStop: 'runtime:quit-and-stop',
  runtimesReportUse: 'runtime:report-use',
  settingsChanged: 'settings:changed',
  progressUpdated: 'progress:updated',
  usageGetSummary: 'usage:getSummary',
  usageGetScanStatus: 'usage:getScanStatus',
  usageRescan: 'usage:rescan',
  usageScanProgress: 'usage:scanProgress',
  usageStorage: 'usage:storage',
  usageGetRetention: 'usage:getRetention',
  usageGetLimits: 'usage:getLimits',
  usageGetModelDetail: 'usage:getModelDetail',
  usageLimitsChanged: 'usage:limitsChanged',
  usageSetRetention: 'usage:setRetention',
  pricingRefresh: 'pricing:refresh',
  pricingGetTable: 'pricing:getTable',
  draftsGet: 'drafts:get',
  draftsSet: 'drafts:set',
  draftsClear: 'drafts:clear',
  statsGetAll: 'stats:getAll',
  statsUpsert: 'stats:upsert',
  statsImportLegacy: 'stats:importLegacy',
  devRunMigrations: 'dev:runMigrations',
  notificationsTrigger: 'notifications:trigger',
  notificationsSetBadge: 'notifications:setBadge',
  notificationsNavigate: 'notifications:navigate',
  terminalCreate: 'terminal:create',
  terminalAttach: 'terminal:attach',
  terminalSendInput: 'terminal:sendInput',
  terminalResize: 'terminal:resize',
  terminalDestroy: 'terminal:destroy',
  terminalKill: 'terminal:kill',
  terminalData: 'terminal:data',
  harnessListAdapters: 'harness:list',
  harnessGetActive: 'harness:getActive',
  harnessSetActive: 'harness:setActive',
  harnessAuth: 'harness:auth',
  harnessConfigGet: 'harness:config:get',
  harnessConfigSet: 'harness:config:set',
  harnessConfigSecretSet: 'harness:config:secret:set',
  harnessConfigSecretDelete: 'harness:config:secret:delete',
  harnessAuthAction: 'harness:auth:action',
  remoteGetState: 'remote:getState',
  remoteConfigure: 'remote:configure',
  remoteSetRelay: 'remote:setRelay',
  remoteRegenerateCertificate: 'remote:regenerateCertificate',
  remoteListTokens: 'remote:listTokens',
  remoteIssueToken: 'remote:issueToken',
  remoteRevokeToken: 'remote:revokeToken',
  remoteCreatePairingCode: 'remote:createPairingCode',
  remoteCancelPairingCode: 'remote:cancelPairingCode',
  remoteListDevices: 'remote:listDevices',
  remoteRevokeDevice: 'remote:revokeDevice',
  remoteListAudit: 'remote:listAudit',
  remoteChoosePemFile: 'remote:choosePemFile',
} as const

export interface WorkflowApproval {
  /** What the user reviewed; a file that differs is not enabled. */
  hash: string
  scope: 'global' | 'project'
  inputs: Record<string, unknown>
  parentSessionId: string
}

export interface WorkflowGate {
  runId: string
  stepId: string
  attempt: number
  projectPath: string
  name: string
  prompt: string
  since: number
}

export interface WorkflowOverview {
  definitions: Array<{
    id: string; name: string; errors: string[]; hash: string; scope: 'global' | 'project'; source: string
    triggers: import('./workflow').WorkflowTrigger[]
    /** The project action that decides whether an automatic run goes on. */
    precheck?: string
  }>
  approvals: Array<{
    id: string
    /** False while the file is missing, invalid, or not the one that was reviewed. */
    active: boolean
    inputs: Record<string, unknown>
    parentSessionId?: string
    error?: string
    nextRunAt?: number
  }>
  runs: Array<{
    id: string; workflowId: string; status: string; planId: string | null; trigger: Record<string, unknown>; startedAt: number | null
    steps: Array<{ stepId: string; attempt: number; status: string; output: string | null; error: string | null; gate: boolean; precheck?: boolean }>
  }>
}
