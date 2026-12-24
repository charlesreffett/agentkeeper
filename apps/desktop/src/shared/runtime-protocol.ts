import type { Agent, Approval, IPC_CHANNELS, QueuedMessage, RuntimeStatus, Session } from './ipc-contract'

type ChannelKey = keyof typeof IPC_CHANNELS

/**
 * IPC channels the runtime process owns. The desktop main process forwards
 * each one to the runtime as a JSON-RPC request named after the channel, with
 * the renderer's argument list as params, so `AgentKeeperApi` stays the only
 * request contract. `main/runtime-routes.ts` says which runtime a call goes to.
 */
export const RUNTIME_CHANNEL_KEYS = [
  'workflowsInspect',
  'workflowsDecide',
  'workflowsCancel',
  'workflowsStart',
  'harnessUpdatesGetState',
  'harnessUpdatesCheck',
  'harnessUpdatesRun',
  'projectsAdd',
  'projectsCheckFolder',
  'projectsRemove',
  'projectsList',
  'projectsReorder',
  'projectsGetFocused',
  'projectsSetFocused',
  'projectsGetPinnedBranches',
  'projectsSetPinnedBranches',
  'projectsRename',
  'projectsUpdate',
  'projectsCreate',
  'projectRecentList',
  'projectRecentRemove',
  'sessionsSearchMessages',
  'sessionsList',
  'sessionsRead',
  'sessionsReadSubagent',
  'sessionStart',
  'sessionInput',
  'sessionSteerInput',
  'sessionListQueued',
  'sessionRemoveQueued',
  'sessionSteerQueued',
  'sessionUpdateQueued',
  'sessionSendQueuedNow',
  'sessionInterrupt',
  'sessionTerminate',
  'taskCleanupPreview',
  'taskCleanupExecute',
  'taskCleanupRuns',
  'taskCleanupWorktrees',
  'taskCleanupOffers',
  'taskCleanupDismissOffer',
  'worktreesList',
  'worktreesCreate',
  'worktreesRemove',
  'worktreesGitDiffStat',
  'rolesList',
  'rolesSave',
  'rolesRemove',
  'rolesGenerate',
  'agenciesList',
  'agenciesSave',
  'agenciesRemove',
  'agenciesStart',
  'skillsList',
  'skillsInstall',
  'skillsPreview',
  'skillsRemove',
  'skillsRemoveMany',
  'skillsAdopt',
  'skillsGenerate',
  'skillsSave',
  'commandsList',
  'commandsListInvocables',
  'commandsGenerate',
  'commandsSave',
  'commandsRemove',
  'commandsAdopt',
  'remotesDetect',
  'sessionsAssignmentActivity',
  'sessionsListPersisted',
  'sessionsGetByLocalId',
  'sessionsResumeInTerminal',
  'sessionsTerminalOwners',
  'sessionsResumeInChat',
  'sessionsResume',
  'sessionsDeletePersisted',
  'sessionsTouchPersisted',
  'sessionsReopen',
  'sessionsContextImage',
  'sessionsPreviewContext',
  'sessionsSaveContext',
  'sessionsSetModel',
  'sessionsSetResponseLanguage',
  'sessionsSetEffort',
  'sessionsSetPermissionMode',
  'sessionsListUsageLimitHolds',
  'sessionsSetUsageLimitAutoContinue',
  'sessionsContinueAfterUsageLimit',
  'sessionsDeleteHistorical',
  'sessionsDeleteAllHistorical',
  'sessionsDeleteAllPersisted',
  'sessionsGetAgents',
  'sessionsListTrackedSdkIds',
  'sessionsAddAgent',
  'sessionsReconnectMcp',
  'sessionsEditAndRerun',
  'sessionsUndoEditAndRerun',
  'sessionsGeneratePrediction',
  'sessionsCancelPrediction',
  'agenciesResume',
  'agenciesSetFallbackModel',
  'reviewNotesList',
  'reviewNotesAdd',
  'reviewNotesStatus',
  'reviewNotesCompose',
  'diffsRevert',
  'diffsGet',
  'diffsTurns',
  'diffsCommits',
  'gitGetBranch',
  'gitGetStatus',
  'gitStageFiles',
  'gitUnstageFiles',
  'gitCommit',
  'gitPush',
  'gitPull',
  'gitCreateBranch',
  'gitListBranches',
  'gitIsRepo',
  'gitSwitchBranch',
  'gitSwitchBranchCreate',
  'gitSuggestCommits',
  'fsListDirectory',
  'fsReadFile',
  'fsSearchFiles',
  'plansList',
  'plansGet',
  'plansCreate',
  'plansUpdate',
  'plansDelete',
  'plansListJobs',
  'plansLinkSession',
  'policyGet',
  'policySave',
  'policyAddRule',
  'policyTest',
  'projectActionsGet',
  'projectActionsSaveFile',
  'projectActionsTrust',
  'projectActionsRevokeTrust',
  'projectActionsRun',
  'projectActionsCancel',
  'projectActionsListRuns',
  'approvalsList',
  'approvalsDecide',
  'progressForSession',
  'usageGetSummary',
  'usageGetScanStatus',
  'usageGetLimits',
  'usageGetModelDetail',
  'usageGetRetention',
  'usageSetRetention',
  'usageRescan',
  'pricingGetTable',
  'pricingRefresh',
  'modelsList',
  'modelsRefresh',
  'draftsGet',
  'draftsSet',
  'draftsClear',
  'statsGetAll',
  'statsUpsert',
  'statsImportLegacy',
  'harnessListAdapters',
  'harnessGetActive',
  'harnessSetActive',
  'harnessAuth',
  'harnessConfigGet',
  'harnessConfigSet',
  'harnessConfigSecretSet',
  'harnessConfigSecretDelete',
  'harnessAuthAction',
  'terminalCreate',
  'terminalAttach',
  'terminalSendInput',
  'terminalResize',
  'terminalDestroy',
  'terminalKill',
  'resetExecute',
  'devRunMigrations',
] as const satisfies readonly ChannelKey[]

/** Channels that only the app's own main renderer may call. */
export const TRUSTED_RUNTIME_CHANNEL_KEYS = [
  'workflowsInspect',
  'workflowsDecide',
  'workflowsCancel',
  'workflowsStart',
  'harnessUpdatesRun',
  'sessionsResumeInTerminal',
  'sessionsTerminalOwners',
  'sessionsResumeInChat',
  'sessionsReopen',
  'sessionsContextImage',
  'sessionsPreviewContext',
  'sessionsSaveContext',
  'sessionsSetModel',
  'sessionsSetResponseLanguage',
  'sessionsGeneratePrediction',
  'sessionsCancelPrediction',
] as const satisfies readonly (typeof RUNTIME_CHANNEL_KEYS)[number][]

/**
 * Runtime modules the desktop calls directly, outside the renderer contract:
 * plugin storage, remote-access logic, and client callbacks. Each function is
 * exposed as `internal:<module>.<function>` with its argument list.
 */
export const RUNTIME_MODULES = ['pluginStore', 'remoteService', 'remoteTokens', 'clientFacade'] as const
export type RuntimeModuleName = (typeof RUNTIME_MODULES)[number]

export const INTERNAL_METHOD_PREFIX = 'internal:'

export function internalMethod(module: RuntimeModuleName, fn: string): string {
  return INTERNAL_METHOD_PREFIX + module + '.' + fn
}

/** Requests the runtime makes of a client that offers the capability. */
export const CLIENT_METHODS = {
  browserTool: 'client.browserTool',
  closeSessionTabs: 'client.closeSessionTabs',
  workItems: 'client.workItems',
} as const

export const CLIENT_CAPABILITIES = {
  browser: 'browser',
  /** The client's user allows agents to drive its in-app browser. */
  browserAgentTools: 'browserAgentTools',
  workItems: 'workItems',
} as const

/** What a client needs when it is too far behind to replay events. */
export interface RuntimeSnapshot {
  approvals: Approval[]
  sessions: Array<{ session: Session; agents: Agent[] }>
  queues: Record<string, QueuedMessage[]>
}

export type { RuntimeStatus, RuntimeStatusState } from './ipc-contract'

/** What one connection reports about itself; the connection manager adds the runtime id. */
export type HostStatus = Omit<RuntimeStatus, 'runtimeId'>
