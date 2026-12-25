import type { BrowserAgentClick, BrowserCommand, BrowserFindResult, BrowserPage, BrowserShortcut, BrowserTab, BrowserTabsChanged, ForwardedPort, OpenLinkInput, PickedElement } from '../shared/browser'
import type { CreateEnvironmentInput, EnvironmentDestroyPreview, EnvironmentDestroyResult, EnvironmentInfo } from '../shared/environments'
import type { ReviewNote, NewReviewNote } from '../shared/diffs'
import type { DiffSource, DiffResult, DiffCommit, TurnSnapshot } from '../shared/diffs'
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  IPC_CHANNELS,
  type RuntimeStatus,
  type ProjectFolderCheck,
  type FolderListing,
  type RuntimeConnectionInfo,
  type RuntimeConnectionSetting,
  type SessionTerminal,
  type SessionTerminalOwner,
  type AddAgentParams,
  type Agent,
  type AgencyDraft,
  type AgencyScalingUpdate,
  type GitDiffStatFile,
  type AgencyScope,
  type AppSettings,
  type I18nState,
  type Attachment,
  type HarnessInfo,
  type HarnessAuthInfo,
  type UsageLimitsEntry,
  type UsageModelDetail,
  type UsageModelDetailRequest,
  type UsageLimitsRefresh,
  type UsageRetentionInfo,
  type UsageScanStatus,
  type UsageSummary,
  type UsageSummaryRequest,
  type DraftRecord,
  type FsEntry,
  type FileSearchResult,
  type FsChangedEvent,
  type GitBranchChangedEvent,
  type GitStatusChangedEvent,
  type BranchInfo,
  type SwitchBranchOptions,
  type SwitchResult,
  type CommitSuggestion,
  type FileContent,
  type GitStatus,
  type IssueTransition,
  type LiveSessionEvent,
  type QueuedMessage,
  type QueuedMessagesUpdate,
  type LiveSessionStats,
  type LiveSessionStatusUpdate,
  type AgentKeeperApi,
  type ActionRun,
  type ActionRunOutputEvent,
  type ProjectActionNotice,
  type ProjectActionsState,
  type RemoveWorktreeResult,
  type CleanupScope,
  type CleanupOptions,
  type CleanupProgressEvent,
  type CleanupOffer,
  type RunProjectActionInput,
  type RunProjectActionResult,
  type SaveProjectConfigResult,
  type Plan,
  type PlansCreateInput,
  type PlansUpdateInput,
  type PlanJob,
  type SessionActivity,
  type ProgressUpdatedEvent,
  type Session,
  type PermissionMode,
  type ModelPricing,
  type ModelsListResult,
  type HarnessModelSnapshot,
  type SetModelResult,
  type UsageLimitHold,
  type RemoteSource,
  type ResetRequest,
  type RoleDraft,
  type RoleEffort,
  type RoleScope,
  type RolesGenerateResult,
  type SessionStatRow,
  type RemoveSkillsResult,
  type Skill,
  type SkillPreview,
  type SlashCommand,
  type StartAgencyParams,
  type StartSessionParams,
  type CreateProjectParams,
  type RecentProject,
  type WorkItemCreateParams,
  type WorkItemStatus,
  type PluginRecord,
  type UpdateAvailable,
  type AppUpdateState,
  type HarnessUpdatesSnapshot,
  type HarnessVersionState,
  type Approval,
  type ApprovalDecisionInput,
  type PolicyFileState,
  type PolicyRule,
  type PolicyTestResult,
  type ApprovalsChangedEvent,
  type IssuedRemoteToken, RemoteDevice, PairingCode, CreatePairingCodeInput,
  type IssueRemoteTokenInput,
  type RemoteAccessState,
  type RemoteAuditEntry,
  type RemoteClient,
  type RemoteEndpointSettings,
  type RemoteToken,
} from '../shared/ipc-contract'

/**
 * JSON round-trip to strip Vue reactive Proxies, class instances, and
 * anything else that Electron's structured-clone IPC refuses. Primitives
 * pass through unchanged. Applied uniformly in invoke() below so call
 * sites never have to think about it.
 */
function toPlain<T>(value: T): T {
  if (value === null || value === undefined) return value
  if (typeof value !== 'object') return value
  return JSON.parse(JSON.stringify(value)) as T
}

function describeArg(a: unknown): string {
  if (a === null) return 'null'
  if (a === undefined) return 'undefined'
  if (Array.isArray(a)) return `array(${a.length})` // i18n-ignore: diagnostic
  if (typeof a === 'object') {
    const ctor = (a as object).constructor?.name ?? 'object'
    const keys = Object.keys(a as object).slice(0, 6).join(',')
    return `${ctor}{${keys}}`
  }
  return typeof a
}

function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const plainArgs = args.map(toPlain)
  // Fast-fail: verify the payload actually crosses structured-clone BEFORE
  // ipcRenderer.invoke does it, so the error surfaces with our own context
  // instead of Electron's opaque "An object could not be cloned."
  try {
    structuredClone(plainArgs)
  } catch (err) {
    const shape = plainArgs.map((a, i) => `${i}:${describeArg(a)}`).join(' ')
    const reason = err instanceof Error ? err.message : String(err)
    console.error('[preload] IPC clone-check failed', {
      channel,
      shape,
      reason,
      rawArgs: args,
      plainArgs,
    })
    throw new Error(
      `IPC ${channel}: args not structured-clone safe after toPlain [${shape}] — ${reason}`, // i18n-ignore: developer diagnostic
    )
  }
  return ipcRenderer.invoke(channel, ...plainArgs)
}

function onChannel<P>(
  channel: string,
  callback: (payload: P) => void,
): () => void {
  const listener = (_event: IpcRendererEvent, payload: P) => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.off(channel, listener)
  }
}

const api: AgentKeeperApi = {
  voice: {
    kokoroStatus: () => ipcRenderer.invoke('voice:kokoroStatus'),
    kokoroAction: (action) => ipcRenderer.invoke('voice:kokoroAction', action),
    resolveOutput: () => ipcRenderer.invoke('voice:resolveOutput'),
    synthesize: (...args) => ipcRenderer.invoke('voice:synthesize', ...args),
    onAudio: (cb) => onChannel('voice:audio', cb),
    onStop: (cb) => onChannel('voice:stop', cb),
    indicator: (active) => ipcRenderer.invoke('voice:indicator', active),
    onModelProgress: (cb) => onChannel('voice:progress', cb),
    listEngines: (...args) => ipcRenderer.invoke('voice:listEngines', ...args),
    getEngineStatus: (...args) => ipcRenderer.invoke('voice:getEngineStatus', ...args),
    testEngine: (...args) => ipcRenderer.invoke('voice:testEngine', ...args),
    listModels: (...args) => ipcRenderer.invoke('voice:listModels', ...args),
    listVoices: (...args) => ipcRenderer.invoke('voice:listVoices', ...args),
    downloadModel: (...args) => ipcRenderer.invoke('voice:downloadModel', ...args),
    deleteModel: (...args) => ipcRenderer.invoke('voice:deleteModel', ...args),
    setEngineSecret: (...args) => ipcRenderer.invoke('voice:setEngineSecret', ...args),
    clearEngineSecret: (...args) => ipcRenderer.invoke('voice:clearEngineSecret', ...args),
    transcribe: (...args) => ipcRenderer.invoke('voice:transcribe', ...args),
    cancel: (...args) => ipcRenderer.invoke('voice:cancel', ...args),
  },
  appUpdates: {
    getState: () => invoke(IPC_CHANNELS.appUpdatesGetState) as Promise<AppUpdateState>,
    check: () => invoke(IPC_CHANNELS.appUpdatesCheck) as Promise<AppUpdateState>,
    download: () => invoke(IPC_CHANNELS.appUpdatesDownload) as Promise<void>,
    install: () => invoke(IPC_CHANNELS.appUpdatesInstall) as Promise<void>,
    onStateChanged: (callback) =>
      onChannel<AppUpdateState>(IPC_CHANNELS.appUpdatesStateChanged, callback),
  },
  harnessUpdates: {
    getState: () => invoke(IPC_CHANNELS.harnessUpdatesGetState) as Promise<HarnessUpdatesSnapshot>,
    check: () => invoke(IPC_CHANNELS.harnessUpdatesCheck) as Promise<HarnessUpdatesSnapshot>,
    update: (harnessId: string) => invoke(IPC_CHANNELS.harnessUpdatesRun, harnessId) as Promise<HarnessVersionState>,
    onStateChanged: (callback) =>
      onChannel<HarnessUpdatesSnapshot>(IPC_CHANNELS.harnessUpdatesStateChanged, callback),
  },
  projects: {
    add: (projectPath: string) =>
      invoke(IPC_CHANNELS.projectsAdd, projectPath) as Promise<never>,
    remove: (projectPath: string) =>
      invoke(IPC_CHANNELS.projectsRemove, projectPath) as Promise<void>,
    rename: (oldPath: string, newName: string, renameDir: boolean) =>
      invoke(IPC_CHANNELS.projectsRename, oldPath, newName, renameDir) as Promise<never>,
    update: (oldPath: string, name: string, sourcePath: string) =>
      invoke(IPC_CHANNELS.projectsUpdate, oldPath, name, sourcePath) as Promise<RecentProject>,
    reveal: (projectPath: string) =>
      invoke(IPC_CHANNELS.projectsReveal, projectPath) as Promise<void>,
    reorder: (paths: string[]) =>
      invoke(IPC_CHANNELS.projectsReorder, paths) as Promise<void>,
    list: () => invoke(IPC_CHANNELS.projectsList) as Promise<never>,
    getFocused: () => invoke(IPC_CHANNELS.projectsGetFocused) as Promise<never>,
    setFocused: (projectPath: string | null) =>
      invoke(IPC_CHANNELS.projectsSetFocused, projectPath) as Promise<void>,
    pickFolder: () => invoke(IPC_CHANNELS.projectsPickFolder) as Promise<string | null>,
    browseFolders: (folder: string, filter?: string) => invoke(IPC_CHANNELS.projectsBrowseFolders, folder, filter ?? '') as Promise<FolderListing>,
    checkFolder: (folder: string) => invoke(IPC_CHANNELS.projectsCheckFolder, folder) as Promise<ProjectFolderCheck>,
    create: (params: CreateProjectParams) =>
      invoke(IPC_CHANNELS.projectsCreate, params) as Promise<RecentProject>,
    getPinnedBranches: (projectPath: string) =>
      invoke(IPC_CHANNELS.projectsGetPinnedBranches, projectPath) as Promise<string[]>,
    setPinnedBranches: (projectPath: string, branches: string[]) =>
      invoke(IPC_CHANNELS.projectsSetPinnedBranches, projectPath, branches) as Promise<void>,
  },
  project: {
    pick: () => invoke(IPC_CHANNELS.projectPick) as Promise<never>,
    recent: {
      list: () => invoke(IPC_CHANNELS.projectRecentList) as Promise<never>,
      remove: (path: string) =>
        invoke(IPC_CHANNELS.projectRecentRemove, path) as Promise<void>,
    },
  },
  sessions: {
    searchMessages: (projectPath: string | null, sessionId: string, query: string, harnessId?: string) =>
      invoke(IPC_CHANNELS.sessionsSearchMessages, projectPath, sessionId, query, harnessId) as Promise<string | null>,
    list: (projectPath: string | null) =>
      invoke(IPC_CHANNELS.sessionsList, projectPath) as Promise<never>,
    read: (projectPath: string | null, sessionId: string, harnessId?: string) =>
      invoke(IPC_CHANNELS.sessionsRead, projectPath, sessionId, harnessId) as Promise<never>,
    readSubagent: (projectPath: string | null, sessionId: string, toolUseId: string, harnessId: string) =>
      invoke(IPC_CHANNELS.sessionsReadSubagent, projectPath, sessionId, toolUseId, harnessId) as Promise<never>,
    start: (params: StartSessionParams) =>
      invoke(IPC_CHANNELS.sessionStart, params) as Promise<string>,
    sendInput: (sessionId: string, text: string, attachments?: Attachment[]) =>
      invoke(IPC_CHANNELS.sessionInput, sessionId, text, attachments) as Promise<void>,
    steerInput: (sessionId: string, text: string, attachments?: Attachment[]) =>
      invoke(IPC_CHANNELS.sessionSteerInput, sessionId, text, attachments) as Promise<void>,
    interrupt: (sessionId: string) =>
      invoke(IPC_CHANNELS.sessionInterrupt, sessionId) as Promise<boolean>,
    terminate: (sessionId: string) =>
      invoke(IPC_CHANNELS.sessionTerminate, sessionId) as Promise<void>,
    onEvent: (cb) => onChannel<LiveSessionEvent>(IPC_CHANNELS.sessionEvent, cb),
    onStatus: (cb) =>
      onChannel<LiveSessionStatusUpdate>(IPC_CHANNELS.sessionStatus, cb),
    listQueued: (sessionId: string) =>
      invoke(IPC_CHANNELS.sessionListQueued, sessionId) as Promise<QueuedMessage[]>,
    removeQueued: (id: string) =>
      invoke(IPC_CHANNELS.sessionRemoveQueued, id) as Promise<void>,
    steerQueued: (id: string) =>
      invoke(IPC_CHANNELS.sessionSteerQueued, id) as Promise<void>,
    updateQueued: (id: string, text: string) =>
      invoke(IPC_CHANNELS.sessionUpdateQueued, id, text) as Promise<void>,
    sendQueuedNow: (sessionId: string) =>
      invoke(IPC_CHANNELS.sessionSendQueuedNow, sessionId) as Promise<void>,
    onQueue: (cb) => onChannel<QueuedMessagesUpdate>(IPC_CHANNELS.sessionQueue, cb),
    onStats: (cb) => onChannel<LiveSessionStats>(IPC_CHANNELS.sessionStats, cb),
    onCreated: (cb) => onChannel<string>(IPC_CHANNELS.sessionCreated, cb),
    onDeleted: (cb) => onChannel<string>(IPC_CHANNELS.sessionDeleted, cb),
    assignmentActivity: (parentId: string) =>
      invoke(IPC_CHANNELS.sessionsAssignmentActivity, parentId) as Promise<import('../shared/ipc-contract').AssignmentActivity[]>,
    listPersisted: (projectPath: string | null) =>
      invoke(IPC_CHANNELS.sessionsListPersisted, projectPath) as Promise<Session[]>,
    getByLocalId: (localId: string) =>
      invoke(IPC_CHANNELS.sessionsGetByLocalId, localId) as Promise<Session | null>,
    exportMarkdown: (text: string) => invoke(IPC_CHANNELS.sessionsExportMarkdown, text) as Promise<void>,
    resumeInTerminal: (sessionId: string) =>
      invoke(IPC_CHANNELS.sessionsResumeInTerminal, sessionId) as Promise<SessionTerminal>,
    terminalOwners: () =>
      invoke(IPC_CHANNELS.sessionsTerminalOwners) as Promise<SessionTerminalOwner[]>,
    resumeInChat: (sessionId: string) =>
      invoke(IPC_CHANNELS.sessionsResumeInChat, sessionId) as Promise<void>,
    resume: (localId: string) =>
      invoke(IPC_CHANNELS.sessionsResume, localId) as Promise<string>,
    deletePersisted: (localId: string) =>
      invoke(IPC_CHANNELS.sessionsDeletePersisted, localId) as Promise<void>,
    touchPersisted: (localId: string) =>
      invoke(IPC_CHANNELS.sessionsTouchPersisted, localId) as Promise<void>,
    reopen: (id, source) => invoke(IPC_CHANNELS.sessionsReopen, id, source) as Promise<import('../shared/ipc-contract').Agent>,
    contextImage: (id, key) => invoke(IPC_CHANNELS.sessionsContextImage, id, key) as Promise<string>,
    previewContext: (id, harness, model) =>
      invoke(IPC_CHANNELS.sessionsPreviewContext, id, harness, model) as Promise<import('../shared/session-context').ContextPreview>,
    saveContext: (id, choice) => invoke(IPC_CHANNELS.sessionsSaveContext, id, choice) as Promise<void>,
    setModel: (localId, model, harnessId, choice) =>
      invoke(IPC_CHANNELS.sessionsSetModel, localId, model, harnessId, choice) as Promise<SetModelResult>,
    setEffort: (localId: string, effort: RoleEffort) =>
      invoke(IPC_CHANNELS.sessionsSetEffort, localId, effort) as Promise<void>,
    setResponseLanguage: (sessionLocalId, language) =>
      invoke(IPC_CHANNELS.sessionsSetResponseLanguage, sessionLocalId, language) as Promise<void>,
    setPermissionMode: (localId: string, mode: PermissionMode) =>
      invoke(IPC_CHANNELS.sessionsSetPermissionMode, localId, mode) as Promise<void>,
    listUsageLimitHolds: () =>
      invoke(IPC_CHANNELS.sessionsListUsageLimitHolds) as Promise<UsageLimitHold[]>,
    setUsageLimitAutoContinue: (agentLocalId: string, enabled: boolean) =>
      invoke(IPC_CHANNELS.sessionsSetUsageLimitAutoContinue, agentLocalId, enabled) as Promise<UsageLimitHold | null>,
    continueAfterUsageLimit: (agentLocalId: string) =>
      invoke(IPC_CHANNELS.sessionsContinueAfterUsageLimit, agentLocalId) as Promise<void>,
    deleteHistorical: (projectPath: string | null, sessionId: string) =>
      invoke(IPC_CHANNELS.sessionsDeleteHistorical, projectPath, sessionId) as Promise<void>,
    deleteAllHistorical: (projectPath: string | null) =>
      invoke(IPC_CHANNELS.sessionsDeleteAllHistorical, projectPath) as Promise<void>,
    deleteAllPersisted: (projectPath: string | null) =>
      invoke(IPC_CHANNELS.sessionsDeleteAllPersisted, projectPath) as Promise<void>,
    getAgents: (sessionLocalId: string) =>
      invoke(IPC_CHANNELS.sessionsGetAgents, sessionLocalId) as Promise<Agent[]>,
    addAgent: (sessionLocalId: string, params: AddAgentParams) =>
      invoke(IPC_CHANNELS.sessionsAddAgent, sessionLocalId, params) as Promise<string>,
    listTrackedSdkIds: (projectPath: string | null) =>
      invoke(IPC_CHANNELS.sessionsListTrackedSdkIds, projectPath) as Promise<string[]>,
    reconnectMcp: (agentLocalId: string) =>
      invoke(IPC_CHANNELS.sessionsReconnectMcp, agentLocalId) as Promise<void>,
    editAndRerun: (agentLocalId: string, truncateFromUuid: string, newText: string, originalText?: string | null, attachments?: Attachment[]) =>
      invoke(IPC_CHANNELS.sessionsEditAndRerun, agentLocalId, truncateFromUuid, newText, originalText, attachments) as Promise<void>,
    undoEditAndRerun: (agentLocalId: string) =>
      invoke(IPC_CHANNELS.sessionsUndoEditAndRerun, agentLocalId) as Promise<void>,
    generatePrediction: (request) =>
      invoke(IPC_CHANNELS.sessionsGeneratePrediction, request) as ReturnType<AgentKeeperApi['sessions']['generatePrediction']>,
    cancelPrediction: (agentLocalId: string) =>
      invoke(IPC_CHANNELS.sessionsCancelPrediction, agentLocalId) as Promise<void>,
  },
  worktrees: {
    list: (projectPath: string) =>
      invoke(IPC_CHANNELS.worktreesList, projectPath) as Promise<never>,
    create: (projectPath: string, options: { baseRef?: string; branchRequest: string }) =>
      invoke(IPC_CHANNELS.worktreesCreate, projectPath, options) as Promise<never>,
    remove: (projectPath: string, worktreePath: string, options?: { force?: boolean; ignoreCleanupFailure?: boolean }) =>
      invoke(IPC_CHANNELS.worktreesRemove, projectPath, worktreePath, options ?? {}) as Promise<RemoveWorktreeResult>,
    gitDiffStat: (worktreePath: string, baseBranch?: string) =>
      invoke(IPC_CHANNELS.worktreesGitDiffStat, worktreePath, baseBranch) as Promise<GitDiffStatFile[]>,
  },
  taskCleanup: {
    preview: (scope: CleanupScope) => invoke(IPC_CHANNELS.taskCleanupPreview, scope) as ReturnType<AgentKeeperApi['taskCleanup']['preview']>,
    execute: (scope: CleanupScope, options?: CleanupOptions) => invoke(IPC_CHANNELS.taskCleanupExecute, scope, options ?? {}) as ReturnType<AgentKeeperApi['taskCleanup']['execute']>,
    runs: () => invoke(IPC_CHANNELS.taskCleanupRuns) as ReturnType<AgentKeeperApi['taskCleanup']['runs']>,
    worktrees: (projectPath: string) => invoke(IPC_CHANNELS.taskCleanupWorktrees, projectPath) as ReturnType<AgentKeeperApi['taskCleanup']['worktrees']>,
    onProgress: (cb: (event: CleanupProgressEvent) => void) => onChannel<CleanupProgressEvent>(IPC_CHANNELS.taskCleanupProgress, cb),
    offers: () => invoke(IPC_CHANNELS.taskCleanupOffers) as Promise<CleanupOffer[]>,
    dismissOffer: (id: string) => invoke(IPC_CHANNELS.taskCleanupDismissOffer, id) as Promise<void>,
    onOffer: (cb: (offer: CleanupOffer) => void) => onChannel<CleanupOffer>(IPC_CHANNELS.taskCleanupOffer, cb),
  },
  roles: {
    list: (projectPath: string | null) =>
      invoke(IPC_CHANNELS.rolesList, projectPath) as Promise<never>,
    save: (scope: RoleScope, projectPath: string | null, role: RoleDraft) =>
      invoke(IPC_CHANNELS.rolesSave, scope, projectPath, role) as Promise<never>,
    remove: (scope: RoleScope, projectPath: string | null, id: string) =>
      invoke(IPC_CHANNELS.rolesRemove, scope, projectPath, id) as Promise<void>,
    generate: (prompt: string): Promise<RolesGenerateResult> =>
      invoke(IPC_CHANNELS.rolesGenerate, prompt) as Promise<RolesGenerateResult>,
  },
  agencies: {
    list: (projectPath: string | null) =>
      invoke(IPC_CHANNELS.agenciesList, projectPath) as Promise<never>,
    save: (scope: AgencyScope, projectPath: string | null, agency: AgencyDraft) =>
      invoke(IPC_CHANNELS.agenciesSave, scope, projectPath, agency) as Promise<never>,
    remove: (scope: AgencyScope, projectPath: string | null, id: string) =>
      invoke(IPC_CHANNELS.agenciesRemove, scope, projectPath, id) as Promise<void>,
    start: (params: StartAgencyParams) =>
      invoke(IPC_CHANNELS.agenciesStart, params) as Promise<never>,
    resume: (instanceId: string) =>
      invoke(IPC_CHANNELS.agenciesResume, instanceId) as Promise<never>,
    setFallbackModel: (instanceId: string, model: string) =>
      invoke(IPC_CHANNELS.agenciesSetFallbackModel, instanceId, model) as Promise<SetModelResult>,
    onScaling: (cb) => onChannel<AgencyScalingUpdate>(IPC_CHANNELS.agencyScaling, cb),
  },
  skills: {
    list: (projectPath: string) =>
      invoke(IPC_CHANNELS.skillsList, projectPath) as Promise<never>,
    install: (
      projectPath: string,
      source: string,
      scope: 'project' | 'global',
      skillIds?: string[],
    ) =>
      invoke(
        IPC_CHANNELS.skillsInstall,
        projectPath,
        source,
        scope,
        skillIds,
      ) as Promise<void>,
    remove: (projectPath: string, skill: Skill) =>
      invoke(IPC_CHANNELS.skillsRemove, projectPath, skill) as Promise<void>,
    removeMany: (projectPath: string, skills: Skill[]) =>
      invoke(IPC_CHANNELS.skillsRemoveMany, projectPath, skills) as Promise<RemoveSkillsResult>,
    adopt: (projectPath: string, skill: Skill) =>
      invoke(IPC_CHANNELS.skillsAdopt, projectPath, skill) as Promise<void>,
    preview: (projectPath: string, source: string): Promise<SkillPreview[]> =>
      invoke(IPC_CHANNELS.skillsPreview, projectPath, source) as Promise<
        SkillPreview[]
      >,
    generate: (prompt: string): Promise<string> =>
      invoke(IPC_CHANNELS.skillsGenerate, prompt) as Promise<string>,
    save: (
      projectPath: string,
      id: string,
      scope: 'project' | 'global',
      content: string,
    ): Promise<Skill> =>
      invoke(IPC_CHANNELS.skillsSave, projectPath, id, scope, content) as Promise<Skill>,
  },
  commands: {
    generate: (prompt: string) =>
      invoke(IPC_CHANNELS.commandsGenerate, prompt) as Promise<string>,
    list: (projectPath: string) =>
      invoke(IPC_CHANNELS.commandsList, projectPath) as Promise<never>,
    listInvocables: (projectPath: string | null, harnessId: string) =>
      invoke(IPC_CHANNELS.commandsListInvocables, projectPath, harnessId) as Promise<never>,
    save: (
      scope: 'project' | 'global',
      projectPath: string,
      id: string,
      body: string,
      existing?: SlashCommand,
    ) =>
      invoke(
        IPC_CHANNELS.commandsSave,
        scope,
        projectPath,
        id,
        body,
        existing,
      ) as Promise<never>,
    remove: (projectPath: string, cmd: SlashCommand) =>
      invoke(IPC_CHANNELS.commandsRemove, projectPath, cmd) as Promise<void>,
    adopt: (projectPath: string, cmd: SlashCommand) =>
      invoke(IPC_CHANNELS.commandsAdopt, projectPath, cmd) as Promise<void>,
    onChanged: (callback: () => void) =>
      onChannel<void>(IPC_CHANNELS.commandsChanged, callback),
  },
  i18n: {
    getState: () => invoke(IPC_CHANNELS.i18nGetState) as Promise<never>,
    setLocale: (locale) => invoke(IPC_CHANNELS.i18nSetLocale, locale) as Promise<never>,
    setRegionalFormat: (tag: string) => invoke(IPC_CHANNELS.i18nSetRegionalFormat, tag) as Promise<never>,
    relaunch: () => invoke(IPC_CHANNELS.i18nRelaunch) as Promise<void>,
    onChanged: (callback: (state: I18nState) => void) =>
      onChannel<I18nState>(IPC_CHANNELS.i18nChanged, callback),
  },
  settings: {
    get: () => invoke(IPC_CHANNELS.settingsGet) as Promise<never>,
    set: (partial: Partial<AppSettings>) =>
      invoke(IPC_CHANNELS.settingsSet, partial) as Promise<never>,
    onUiFontSizeChanged: (callback: (size: number) => void) =>
      onChannel<number>(IPC_CHANNELS.settingsUiFontSizeChanged, callback),
    onChanged: (callback: () => void) => onChannel<void>(IPC_CHANNELS.settingsChanged, callback),
  },
  notifications: {
    trigger: (sessionLocalId: string, sessionTitle: string, silent: boolean) =>
      invoke(IPC_CHANNELS.notificationsTrigger, sessionLocalId, sessionTitle, silent) as Promise<void>,
    onNavigate: (callback: (sessionLocalId: string) => void): () => void => {
      const handler = (_event: IpcRendererEvent, sessionLocalId: string) => callback(sessionLocalId)
      ipcRenderer.on(IPC_CHANNELS.notificationsNavigate, handler)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.notificationsNavigate, handler)
    },
  },
  reset: {
    execute: (request: ResetRequest) =>
      invoke(IPC_CHANNELS.resetExecute, request) as Promise<never>,
  },
  plugins: {
    getConfig: (pluginId: string) =>
      invoke(IPC_CHANNELS.pluginsConfigGet, pluginId) as Promise<unknown>,
    setConfig: (pluginId: string, config: unknown) =>
      invoke(IPC_CHANNELS.pluginsConfigSet, pluginId, config) as Promise<void>,
    onEvent: (handler: (event: string, payload: unknown) => void): () => void => {
      const listener = (_: IpcRendererEvent, event: string, payload: unknown) =>
        handler(event, payload)
      ipcRenderer.on(IPC_CHANNELS.pluginEvent, listener)
      return () => ipcRenderer.off(IPC_CHANNELS.pluginEvent, listener)
    },
    onOpenFile: (handler: (filePath: string) => void): () => void =>
      onChannel<string>('plugin:open-file', handler),
    replayUiContributions: () => invoke(IPC_CHANNELS.pluginsReplayUi) as Promise<void>,
    onUiContribution: (
      handler: (data: { pluginId: string; slot: string; contribution: unknown }) => void
    ): (() => void) =>
      onChannel<{ pluginId: string; slot: string; contribution: unknown }>(
        'plugin:ui-contribution',
        handler
      ),
    list: () => invoke(IPC_CHANNELS.pluginsList) as Promise<PluginRecord[]>,
    pickAkpFile: () =>
      invoke(IPC_CHANNELS.pluginsPickAkpFile) as Promise<string | null>,
    prepareAkpInstall: (opts: { filePath?: string; manifestUrl?: string }) =>
      invoke(IPC_CHANNELS.pluginsPrepareAkpInstall, opts) as Promise<{ manifest: import('@agentkeeper/sdk').PluginManifest; token: string }>,
    prepareRuntimeInstall: (pluginId: string) =>
      invoke(IPC_CHANNELS.pluginsPrepareRuntimeInstall, pluginId) as Promise<{ manifest: import('@agentkeeper/sdk').PluginManifest; token: string }>,
    confirmAkpInstall: (token: string) =>
      invoke(IPC_CHANNELS.pluginsConfirmAkpInstall, token) as Promise<void>,
    cancelAkpInstall: (token: string) =>
      invoke(IPC_CHANNELS.pluginsCancelAkpInstall, token) as Promise<void>,
    getDeveloperMode: () => invoke(IPC_CHANNELS.pluginsDeveloperModeGet) as Promise<boolean>,
    setDeveloperMode: (enabled: boolean) => invoke(IPC_CHANNELS.pluginsDeveloperModeSet, enabled) as Promise<boolean>,
    loadDev: (dirPath?: string) =>
      invoke(IPC_CHANNELS.pluginsLoadDev, dirPath) as Promise<{ manifest: import('@agentkeeper/sdk').PluginManifest; token: string } | null>,
    unloadDev: (pluginId: string) =>
      invoke(IPC_CHANNELS.pluginsUnloadDev, pluginId) as Promise<void>,
    uninstall: (pluginId: string) =>
      invoke(IPC_CHANNELS.pluginsUninstall, pluginId) as Promise<void>,
    enable: (pluginId: string) =>
      invoke(IPC_CHANNELS.pluginsEnable, pluginId) as Promise<void>,
    approvePermissions: (pluginId: string) =>
      invoke(IPC_CHANNELS.pluginsApprovePermissions, pluginId) as Promise<void>,
    disable: (pluginId: string) =>
      invoke(IPC_CHANNELS.pluginsDisable, pluginId) as Promise<void>,
    checkUpdates: () =>
      invoke(IPC_CHANNELS.pluginsCheckUpdates) as Promise<UpdateAvailable[]>,
    update: (pluginId: string) =>
      invoke(IPC_CHANNELS.pluginsUpdate, pluginId) as Promise<import('../shared/ipc-contract').PluginUpdateResult>,
    invoke: (pluginId: string, commandId: string, args?: unknown) =>
      invoke(IPC_CHANNELS.pluginsInvoke, pluginId, commandId, args) as Promise<unknown>,
    getRendererBundle: (pluginId: string, viewId: string) =>
      invoke(IPC_CHANNELS.pluginsGetRendererBundle, pluginId, viewId) as Promise<{ script: string }>,
  },
  workItems: {
    list: (sourceId?: string) => invoke(IPC_CHANNELS.workItemsList, sourceId) as Promise<never>,
    get: (reference: { sourceId: string; itemId: string }) => invoke(IPC_CHANNELS.workItemsGet, reference) as Promise<never>,
    updateStatus: (reference: { sourceId: string; itemId: string }, status: WorkItemStatus) =>
      invoke(IPC_CHANNELS.workItemsUpdateStatus, reference, status) as Promise<void>,
    getTransitions: (reference: { sourceId: string; itemId: string }) =>
      invoke(IPC_CHANNELS.workItemsGetTransitions, reference) as Promise<IssueTransition[]>,
    transition: (reference: { sourceId: string; itemId: string }, name: string) =>
      invoke(IPC_CHANNELS.workItemsTransition, reference, name) as Promise<void>,
    create: (sourceId: string, params: WorkItemCreateParams) =>
      invoke(IPC_CHANNELS.workItemsCreate, sourceId, params) as Promise<never>,
  },
  remotes: {
    detect: (projectPath: string) =>
      invoke(IPC_CHANNELS.remotesDetect, projectPath) as Promise<RemoteSource[]>,
  },
  dialog: {
    openFiles: () => invoke(IPC_CHANNELS.dialogOpenFiles) as Promise<Attachment[]>,
  },
  reviewNotes: {
    list: (session: string) => invoke(IPC_CHANNELS.reviewNotesList, session) as Promise<ReviewNote[]>,
    add: (note: NewReviewNote) => invoke(IPC_CHANNELS.reviewNotesAdd, note) as Promise<ReviewNote>,
    status: (session: string, id: string, status: ReviewNote['status']) => invoke(IPC_CHANNELS.reviewNotesStatus, session, id, status) as Promise<void>,
    compose: (session: string, ids: string[]) => invoke(IPC_CHANNELS.reviewNotesCompose, session, ids) as Promise<string>,
  },
  diffs: {
    revert: (worktree: string, agent: string, turn: number) => invoke(IPC_CHANNELS.diffsRevert, worktree, agent, turn) as Promise<{ undoTurn: number }>,
    get: (worktree: string, source: DiffSource) => invoke(IPC_CHANNELS.diffsGet, worktree, source) as Promise<DiffResult>,
    turns: (worktree: string) => invoke(IPC_CHANNELS.diffsTurns, worktree) as Promise<TurnSnapshot[]>,
    commits: (worktree: string, limit?: number) => invoke(IPC_CHANNELS.diffsCommits, worktree, limit) as Promise<DiffCommit[]>,
  },
  git: {
    getBranch: (projectPath: string) =>
      invoke(IPC_CHANNELS.gitGetBranch, projectPath) as Promise<string | null>,
    getStatus: (projectPath: string) =>
      invoke(IPC_CHANNELS.gitGetStatus, projectPath) as Promise<GitStatus>,
    stageFiles: (projectPath: string, files: string[]) =>
      invoke(IPC_CHANNELS.gitStageFiles, projectPath, files) as Promise<void>,
    unstageFiles: (projectPath: string, files: string[]) =>
      invoke(IPC_CHANNELS.gitUnstageFiles, projectPath, files) as Promise<void>,
    commit: (projectPath: string, message: string) =>
      invoke(IPC_CHANNELS.gitCommit, projectPath, message) as Promise<void>,
    push: (projectPath: string) =>
      invoke(IPC_CHANNELS.gitPush, projectPath) as Promise<string>,
    pull: (projectPath: string) =>
      invoke(IPC_CHANNELS.gitPull, projectPath) as Promise<string>,
    createBranch: (projectPath: string, branchName: string) =>
      invoke(IPC_CHANNELS.gitCreateBranch, projectPath, branchName) as Promise<void>,
    listBranches: (projectPath: string) =>
      invoke(IPC_CHANNELS.gitListBranches, projectPath) as Promise<BranchInfo[]>,
    isRepo: (projectPath: string) =>
      invoke(IPC_CHANNELS.gitIsRepo, projectPath) as Promise<boolean>,
    switchBranch: (projectPath: string, name: string, opts?: SwitchBranchOptions) =>
      invoke(IPC_CHANNELS.gitSwitchBranch, projectPath, name, opts) as Promise<SwitchResult>,
    switchBranchCreate: (projectPath: string, name: string, from?: string) =>
      invoke(IPC_CHANNELS.gitSwitchBranchCreate, projectPath, name, from) as Promise<SwitchResult>,
    suggestCommits: (projectPath: string) =>
      invoke(IPC_CHANNELS.gitSuggestCommits, projectPath) as Promise<CommitSuggestion>,
    onStatusChanged: (cb: (event: GitStatusChangedEvent) => void) =>
      onChannel<GitStatusChangedEvent>(IPC_CHANNELS.gitStatusChanged, cb),
    onBranchChanged: (cb: (event: GitBranchChangedEvent) => void) =>
      onChannel<GitBranchChangedEvent>(IPC_CHANNELS.gitBranchChanged, cb),
  },
  fs: {
    listDirectory: (dirPath: string) =>
      invoke(IPC_CHANNELS.fsListDirectory, dirPath) as Promise<FsEntry[]>,
    readFile: (rootPath: string, filePath: string) =>
      invoke(IPC_CHANNELS.fsReadFile, rootPath, filePath) as Promise<FileContent>,
    searchFiles: (rootPath: string, query: string, limit?: number) =>
      invoke(IPC_CHANNELS.fsSearchFiles, rootPath, query, limit) as Promise<FileSearchResult[]>,
    watchStart: (projectPath: string) =>
      invoke(IPC_CHANNELS.fsWatchStart, projectPath) as Promise<void>,
    watchStop: (projectPath: string) =>
      invoke(IPC_CHANNELS.fsWatchStop, projectPath) as Promise<void>,
    onChanged: (cb: (event: FsChangedEvent) => void) =>
      onChannel<FsChangedEvent>(IPC_CHANNELS.fsChanged, cb),
  },
  plans: {
    list: (projectPath: string) =>
      invoke(IPC_CHANNELS.plansList, projectPath) as Promise<Plan[]>,
    get: (projectPath: string, id: string) =>
      invoke(IPC_CHANNELS.plansGet, projectPath, id) as Promise<Plan | null>,
    create: (projectPath: string, data: PlansCreateInput) =>
      invoke(IPC_CHANNELS.plansCreate, projectPath, data) as Promise<Plan>,
    update: (projectPath: string, id: string, patch: PlansUpdateInput) =>
      invoke(IPC_CHANNELS.plansUpdate, projectPath, id, patch) as Promise<Plan | null>,
    delete: (projectPath: string, id: string) =>
      invoke(IPC_CHANNELS.plansDelete, projectPath, id) as Promise<boolean>,
    onUpdated: (cb: (data: { projectPath: string; id: string }) => void) =>
      onChannel<{ projectPath: string; id: string }>(IPC_CHANNELS.planUpdated, cb),
    listJobs: (projectPath: string, planId: string) =>
      invoke(IPC_CHANNELS.plansListJobs, projectPath, planId) as Promise<PlanJob[]>,
    linkSession: (projectPath: string, planId: string, sessionLocalId: string, stepId?: string | null) =>
      invoke(IPC_CHANNELS.plansLinkSession, projectPath, planId, sessionLocalId, stepId ?? null) as Promise<void>,
  },
  policy: {
    get: (scope: 'global' | 'project', projectPath?: string | null) =>
      invoke(IPC_CHANNELS.policyGet, scope, projectPath ?? null) as Promise<PolicyFileState>,
    save: (scope: 'global' | 'project', projectPath: string | null, rules: PolicyRule[]) =>
      invoke(IPC_CHANNELS.policySave, scope, projectPath, rules) as Promise<PolicyFileState>,
    addRule: (scope: 'global' | 'project', projectPath: string | null, rule: PolicyRule) =>
      invoke(IPC_CHANNELS.policyAddRule, scope, projectPath, rule) as Promise<PolicyFileState>,
    test: (command: string, projectPath?: string | null, roleId?: string | null) =>
      invoke(IPC_CHANNELS.policyTest, command, projectPath ?? null, roleId ?? null) as Promise<PolicyTestResult>,
  },
  workflows: {
    inspect: (projectPath: string) => invoke(IPC_CHANNELS.workflowsInspect, projectPath) as Promise<import('../shared/ipc-contract').WorkflowOverview>,
    decide: (runId: string, stepId: string, attempt: number, approved: boolean) => invoke(IPC_CHANNELS.workflowsDecide, runId, stepId, attempt, approved) as Promise<boolean>,
    cancel: (runId: string) => invoke(IPC_CHANNELS.workflowsCancel, runId) as Promise<boolean>,
    start: (projectPath: string, id: string, inputs: Record<string, unknown>, parentSessionId?: string) =>
      invoke(IPC_CHANNELS.workflowsStart, projectPath, id, inputs, parentSessionId) as Promise<string>,
  },
  projectActions: {
    get: (projectPath: string) =>
      invoke(IPC_CHANNELS.projectActionsGet, projectPath) as Promise<ProjectActionsState>,
    saveFile: (projectPath: string, file: 'project' | 'local', text: string) =>
      invoke(IPC_CHANNELS.projectActionsSaveFile, projectPath, file, text) as Promise<SaveProjectConfigResult>,
    trust: (projectPath: string, hash: string) =>
      invoke(IPC_CHANNELS.projectActionsTrust, projectPath, hash) as Promise<ProjectActionsState>,
    revokeTrust: (projectPath: string) =>
      invoke(IPC_CHANNELS.projectActionsRevokeTrust, projectPath) as Promise<ProjectActionsState>,
    run: (input: RunProjectActionInput) =>
      invoke(IPC_CHANNELS.projectActionsRun, input) as Promise<RunProjectActionResult>,
    cancel: (runId: string) =>
      invoke(IPC_CHANNELS.projectActionsCancel, runId) as Promise<boolean>,
    listRuns: (filter: { projectPath?: string; worktreePath?: string; limit?: number }) =>
      invoke(IPC_CHANNELS.projectActionsListRuns, filter) as Promise<ActionRun[]>,
    onRunChanged: (cb: (run: ActionRun) => void) =>
      onChannel<ActionRun>(IPC_CHANNELS.projectActionsRunChanged, cb),
    onOutput: (cb: (event: ActionRunOutputEvent) => void) =>
      onChannel<ActionRunOutputEvent>(IPC_CHANNELS.projectActionsOutput, cb),
    onNotice: (cb: (notice: ProjectActionNotice) => void) =>
      onChannel<ProjectActionNotice>(IPC_CHANNELS.projectActionsNotice, cb),
  },
  environments: {
    list: () => invoke(IPC_CHANNELS.environmentsList) as Promise<EnvironmentInfo[]>,
    create: (input: CreateEnvironmentInput) => invoke(IPC_CHANNELS.environmentsCreate, input) as Promise<EnvironmentInfo>,
    check: (id: string) => invoke(IPC_CHANNELS.environmentsCheck, id) as Promise<EnvironmentInfo>,
    cancel: (id: string) => invoke(IPC_CHANNELS.environmentsCancel, id) as Promise<boolean>,
    suspend: (id: string) => invoke(IPC_CHANNELS.environmentsSuspend, id) as Promise<EnvironmentInfo>,
    resume: (id: string) => invoke(IPC_CHANNELS.environmentsResume, id) as Promise<EnvironmentInfo>,
    connect: (id: string) => invoke(IPC_CHANNELS.environmentsConnect, id) as Promise<RuntimeConnectionInfo>,
    previewDestroy: (id: string) => invoke(IPC_CHANNELS.environmentsPreviewDestroy, id) as Promise<EnvironmentDestroyPreview>,
    destroy: (id: string, confirmation: string) => invoke(IPC_CHANNELS.environmentsDestroy, id, confirmation) as Promise<EnvironmentDestroyResult>,
    forget: (id: string) => invoke(IPC_CHANNELS.environmentsForget, id) as Promise<void>,
    findOrphans: (projectPath: string, recipeId: string) =>
      invoke(IPC_CHANNELS.environmentsFindOrphans, projectPath, recipeId) as Promise<EnvironmentInfo[]>,
    onChanged: (cb: (environments: EnvironmentInfo[]) => void) => onChannel<EnvironmentInfo[]>(IPC_CHANNELS.environmentsChanged, cb),
  },
  browser: {
    list: (sessionLocalId: string) => invoke(IPC_CHANNELS.browserList, sessionLocalId) as Promise<BrowserTab[]>,
    open: (input: { sessionLocalId: string; projectPath: string | null; url: string }) =>
      invoke(IPC_CHANNELS.browserOpen, input) as Promise<BrowserTab>,
    navigate: (tabId: string, url: string) => invoke(IPC_CHANNELS.browserNavigate, tabId, url) as Promise<void>,
    close: (tabId: string) => invoke(IPC_CHANNELS.browserClose, tabId) as Promise<void>,
    command: (tabId: string, command: BrowserCommand) => invoke(IPC_CHANNELS.browserCommand, tabId, command) as Promise<void>,
    find: (tabId: string, text: string, options?: { forward?: boolean; next?: boolean }) =>
      invoke(IPC_CHANNELS.browserFind, tabId, text, options ?? {}) as Promise<void>,
    allowPort: (tabId: string, port: number) => invoke(IPC_CHANNELS.browserAllowPort, tabId, port) as Promise<void>,
    forwards: () => invoke(IPC_CHANNELS.browserForwards) as Promise<ForwardedPort[]>,
    forwardPort: (port: number) => invoke(IPC_CHANNELS.browserForwardPort, port) as Promise<ForwardedPort>,
    stopForward: (port: number) => invoke(IPC_CHANNELS.browserStopForward, port) as Promise<void>,
    onForwardsChanged: (cb: (ports: ForwardedPort[]) => void) => onChannel<ForwardedPort[]>(IPC_CHANNELS.browserForwardsChanged, cb),
    show: (tabId: string | string[] | null) => invoke(IPC_CHANNELS.browserShow, tabId) as Promise<void>,
    pages: () => invoke(IPC_CHANNELS.browserPages) as Promise<BrowserPage[]>,
    onAgentClick: (cb: (event: BrowserAgentClick) => void) => onChannel<BrowserAgentClick>(IPC_CHANNELS.browserAgentClick, cb),
    agentClickNoted: (tabId: string) => invoke(IPC_CHANNELS.browserAgentClickNoted, tabId) as Promise<void>,
    onPages: (cb: (pages: BrowserPage[]) => void) => onChannel<BrowserPage[]>(IPC_CHANNELS.browserPagesChanged, cb),
    screenshot: (tabId: string) => invoke(IPC_CHANNELS.browserScreenshot, tabId) as Promise<string>,
    pickElement: (tabId: string) => invoke(IPC_CHANNELS.browserPickElement, tabId) as Promise<PickedElement | null>,
    cancelPick: (tabId: string) => invoke(IPC_CHANNELS.browserCancelPick, tabId) as Promise<void>,
    onChanged: (cb: (event: BrowserTabsChanged) => void) => onChannel<BrowserTabsChanged>(IPC_CHANNELS.browserChanged, cb),
    onFound: (cb: (event: BrowserFindResult) => void) => onChannel<BrowserFindResult>(IPC_CHANNELS.browserFound, cb),
    onShortcut: (cb: (event: BrowserShortcut) => void) => onChannel<BrowserShortcut>(IPC_CHANNELS.browserShortcut, cb),
  },
  links: {
    open: (input: OpenLinkInput) => invoke(IPC_CHANNELS.linksOpen, input) as Promise<'in-app' | 'handled'>,
    openExternal: (url: string) => invoke(IPC_CHANNELS.linksOpenExternal, url) as Promise<void>,
    onOpenInApp: (cb: (url: string) => void) => onChannel<string>(IPC_CHANNELS.linksOpenInApp, cb),
  },
  runtime: {
    onStatus: (cb: (status: RuntimeStatus) => void) =>
      onChannel<RuntimeStatus>(IPC_CHANNELS.runtimeStatus, cb),
    info: () => invoke(IPC_CHANNELS.runtimeInfo) as Promise<RuntimeConnectionInfo>,
    setConnection: (connection: RuntimeConnectionSetting) =>
      invoke(IPC_CHANNELS.runtimeSetConnection, connection) as Promise<RuntimeConnectionInfo>,
    retry: () => invoke(IPC_CHANNELS.runtimeRetry) as Promise<void>,
  },
  approvals: {
    list: (filter?: { sessionLocalId?: string }) =>
      invoke(IPC_CHANNELS.approvalsList, filter ?? {}) as Promise<Approval[]>,
    decide: (input: ApprovalDecisionInput) =>
      invoke(IPC_CHANNELS.approvalsDecide, input) as Promise<Approval | null>,
    onChanged: (cb: (event: ApprovalsChangedEvent) => void) =>
      onChannel<ApprovalsChangedEvent>(IPC_CHANNELS.approvalsChanged, cb),
  },
  progress: {
    forSession: (sessionLocalId: string) =>
      invoke(IPC_CHANNELS.progressForSession, sessionLocalId) as Promise<SessionActivity>,
    onUpdated: (cb: (data: ProgressUpdatedEvent) => void) =>
      onChannel<ProgressUpdatedEvent>(IPC_CHANNELS.progressUpdated, cb),
  },
  usage: {
    getSummary: (request: UsageSummaryRequest) =>
      invoke(IPC_CHANNELS.usageGetSummary, request) as Promise<UsageSummary>,
    getScanStatus: () =>
      invoke(IPC_CHANNELS.usageGetScanStatus) as Promise<UsageScanStatus>,
    rescan: () =>
      invoke(IPC_CHANNELS.usageRescan) as Promise<UsageScanStatus>,
    onScanProgress: (cb: (status: UsageScanStatus) => void) =>
      onChannel<UsageScanStatus>(IPC_CHANNELS.usageScanProgress, cb),
    getLimits: (refresh: UsageLimitsRefresh) =>
      invoke(IPC_CHANNELS.usageGetLimits, refresh) as Promise<UsageLimitsEntry[]>,
    onLimitsChanged: (cb: (entries: UsageLimitsEntry[]) => void) =>
      onChannel<UsageLimitsEntry[]>(IPC_CHANNELS.usageLimitsChanged, cb),
    getModelDetail: (request: UsageModelDetailRequest) =>
      invoke(IPC_CHANNELS.usageGetModelDetail, request) as Promise<UsageModelDetail>,
    getRetention: () =>
      invoke(IPC_CHANNELS.usageGetRetention) as Promise<UsageRetentionInfo>,
    setRetention: (days: number | null) =>
      invoke(IPC_CHANNELS.usageSetRetention, days) as Promise<UsageRetentionInfo>,
  },
  pricing: {
    getTable: () => invoke(IPC_CHANNELS.pricingGetTable) as Promise<Record<string, ModelPricing>>,
    refresh: () => invoke(IPC_CHANNELS.pricingRefresh) as Promise<Record<string, ModelPricing>>,
  },
  models: {
    list: (harnessId?: string) => invoke(IPC_CHANNELS.modelsList, harnessId) as Promise<ModelsListResult>,
    refresh: (harnessId?: string) => invoke(IPC_CHANNELS.modelsRefresh, harnessId) as Promise<ModelsListResult>,
    onChanged: (callback) => onChannel<HarnessModelSnapshot>(IPC_CHANNELS.modelsChanged, callback),
  },
  drafts: {
    get: (sessionLocalId: string) =>
      invoke(IPC_CHANNELS.draftsGet, sessionLocalId) as Promise<DraftRecord>,
    set: (sessionLocalId: string, text: string, attachments: Attachment[]) =>
      invoke(IPC_CHANNELS.draftsSet, sessionLocalId, text, attachments) as Promise<void>,
    clear: (sessionLocalId: string) =>
      invoke(IPC_CHANNELS.draftsClear, sessionLocalId) as Promise<void>,
  },
  stats: {
    getAll: () =>
      invoke(IPC_CHANNELS.statsGetAll) as Promise<SessionStatRow[]>,
    upsert: (sessionLocalId: string, totalTokens: number, totalCostUsd: number, turnCount: number, inProgressTokens: number) =>
      invoke(IPC_CHANNELS.statsUpsert, sessionLocalId, totalTokens, totalCostUsd, turnCount, inProgressTokens) as Promise<void>,
    importLegacy: (entries: SessionStatRow[]) =>
      invoke(IPC_CHANNELS.statsImportLegacy, entries) as Promise<void>,
  },
  terminal: {
    create: (cwd: string) =>
      invoke(IPC_CHANNELS.terminalCreate, cwd) as Promise<string>,
    attach: (id: string) =>
      invoke(IPC_CHANNELS.terminalAttach, id) as Promise<string>,
    sendInput: (id: string, data: string) =>
      invoke(IPC_CHANNELS.terminalSendInput, id, data) as Promise<void>,
    resize: (id: string, cols: number, rows: number) =>
      invoke(IPC_CHANNELS.terminalResize, id, cols, rows) as Promise<void>,
    destroy: (id: string) =>
      invoke(IPC_CHANNELS.terminalDestroy, id) as Promise<void>,
    kill: (id: string) =>
      invoke(IPC_CHANNELS.terminalKill, id) as Promise<void>,
    onData: (handler: (id: string, data: string) => void): () => void => {
      const listener = (_e: IpcRendererEvent, id: string, data: string) => handler(id, data)
      ipcRenderer.on(IPC_CHANNELS.terminalData, listener)
      return () => ipcRenderer.off(IPC_CHANNELS.terminalData, listener)
    },
  },
  harness: {
    list: () => invoke(IPC_CHANNELS.harnessListAdapters) as Promise<HarnessInfo[]>,
    getActive: () => invoke(IPC_CHANNELS.harnessGetActive) as Promise<HarnessInfo>,
    setActive: (id: string) => invoke(IPC_CHANNELS.harnessSetActive, id) as Promise<void>,
    auth: () => invoke(IPC_CHANNELS.harnessAuth) as Promise<HarnessAuthInfo[]>,
    getConfiguration: (id: string) => invoke(IPC_CHANNELS.harnessConfigGet, id) as Promise<never>,
    setConfiguration: (id: string, values: Record<string, string | boolean>) =>
      invoke(IPC_CHANNELS.harnessConfigSet, id, values) as Promise<void>,
    setSecret: (id: string, fieldId: string, value: string) =>
      invoke(IPC_CHANNELS.harnessConfigSecretSet, id, fieldId, value) as Promise<void>,
    deleteSecret: (id: string, fieldId: string) =>
      invoke(IPC_CHANNELS.harnessConfigSecretDelete, id, fieldId) as Promise<void>,
    authenticate: (id: string) =>
      invoke(IPC_CHANNELS.harnessAuthAction, id) as Promise<string>,
  },
  remote: {
    getState: () => invoke(IPC_CHANNELS.remoteGetState) as Promise<RemoteAccessState>,
    configure: (client: RemoteClient, settings: RemoteEndpointSettings) =>
      invoke(IPC_CHANNELS.remoteConfigure, client, settings) as Promise<RemoteAccessState>,
    regenerateCertificate: () => invoke(IPC_CHANNELS.remoteRegenerateCertificate) as Promise<RemoteAccessState>,
    listTokens: () => invoke(IPC_CHANNELS.remoteListTokens) as Promise<RemoteToken[]>,
    issueToken: (input: IssueRemoteTokenInput) => invoke(IPC_CHANNELS.remoteIssueToken, input) as Promise<IssuedRemoteToken>,
    revokeToken: (id: string) => invoke(IPC_CHANNELS.remoteRevokeToken, id) as Promise<void>,
    createPairingCode: (input: CreatePairingCodeInput) => invoke(IPC_CHANNELS.remoteCreatePairingCode, input) as Promise<PairingCode>,
    cancelPairingCode: (id: string) => invoke(IPC_CHANNELS.remoteCancelPairingCode, id) as Promise<void>,
    listDevices: () => invoke(IPC_CHANNELS.remoteListDevices) as Promise<RemoteDevice[]>,
    revokeDevice: (id: string) => invoke(IPC_CHANNELS.remoteRevokeDevice, id) as Promise<boolean>,
    listAudit: (limit?: number) => invoke(IPC_CHANNELS.remoteListAudit, limit) as Promise<RemoteAuditEntry[]>,
    choosePemFile: () => invoke(IPC_CHANNELS.remoteChoosePemFile) as Promise<string | null>,
  },
  ...(process.env.NODE_ENV === 'development' ? {
    dev: {
      runMigrations: () =>
        invoke(IPC_CHANNELS.devRunMigrations) as Promise<{ applied: number }>,
    },
  } : {}),
}

contextBridge.exposeInMainWorld('agentkeeper', api)

if (process.env.NODE_ENV === 'development') {
  console.log('%c[AgentKeeper dev] run pending migrations: await window.agentkeeper.dev.runMigrations()', 'color: #f59e0b; font-weight: bold')
}
