import type {
  ActionRun, Agency, AgencyInstance, AgencyInstanceSession, AgencyScalingUpdate, Agent, AgentKeeperApi, Approval,
  ApprovalDecisionInput, ApprovalsChangedEvent, AssignmentActivity, BranchInfo, BrowserEvidence, CleanupEvidence, CleanupOffer,
  CleanupOptions, CleanupPlan, CleanupPlanSession, CleanupProgressEvent, CleanupReport, CleanupRunSummary, CleanupScope,
  CleanupWorktreeReport, CloneProjectParams, ComposerPredictionRequest, CreateProjectParams, FsEntry, HistoricalSessionSource, LifecycleReport,
  LiveSessionEvent, LiveSessionStats, LiveSessionStatusUpdate, ManagedWorktree, Plan, PlanJob, PlansCreateInput, PlansUpdateInput,
  ProgressReport, ProgressUpdatedEvent, ProjectActionNotice, ProjectActionsState, ProjectFolderCheck, PushReview, QueuedMessage,
  QueuedMessagesUpdate, RecentProject, RemoveSkillsResult, RemoveWorktreeResult, ResetRequest, Role, RunProjectActionInput,
  RunProjectActionResult, SaveProjectConfigResult, Session, SessionActivity, SessionStatRow, SessionSummary, SessionTerminal,
  SessionTerminalOwner, SessionTranscript, Skill, SlashCommand, StartAgencyParams, StartSessionParams, UsageLimitHold,
  UsageModelDetail, UsageModelDetailRequest, UsageSessionRow, UsageSummaryRequest, WorkflowApproval, WorkflowGate, WorkflowOverview, WorktreeEvaluation, WorktreeInfo,
  WorktreeSafetyReason, SearchHit, SearchTarget,
} from '../shared/ipc-contract'
import type { EnvironmentDestroyPreview, EnvironmentDestroyResult, EnvironmentInfo } from '../shared/environments'
import type { DiffSource, NewReviewNote, ReviewNote, TurnSnapshot } from '../shared/diffs'
import type { RUNTIME_CHANNEL_KEYS } from '../shared/runtime-protocol'
import type { RuntimeTopics } from './runtime/events'
import { list, looseRef, obj, raw, ref, scope, type Shape } from './runtime-shapes'

type RuntimeChannelKey = (typeof RUNTIME_CHANNEL_KEYS)[number]

export interface RuntimeRoute {
  /** The first argument is a RuntimeId, for calls that name no entity. */
  explicit: boolean
  args: ReadonlyArray<Shape<never>>
  result: Shape<never>
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ApiFunction = (...args: any[]) => Promise<unknown>
type ArgShapes<P extends readonly unknown[]> = { [K in keyof P]-?: Shape<NonNullable<P[K]>> }
type Rest<P extends readonly unknown[]> = P extends readonly [unknown, ...infer R] ? R : never
type ResultShape<F extends ApiFunction> = Shape<NonNullable<Awaited<ReturnType<F>>>>

/** A call whose arguments contain at least one ref, which names the runtime. */
function byRef<F extends ApiFunction>(args: ArgShapes<Required<Parameters<F>>>, result: ResultShape<F>): RuntimeRoute {
  return { explicit: false, args: args as unknown as RuntimeRoute['args'], result: result as RuntimeRoute['result'] }
}

/** A call that takes the RuntimeId as its first argument. */
function byRuntime<F extends ApiFunction>(args: ArgShapes<Rest<Required<Parameters<F>>>>, result: ResultShape<F>): RuntimeRoute {
  return { explicit: true, args: args as unknown as RuntimeRoute['args'], result: result as RuntimeRoute['result'] }
}

type Api = AgentKeeperApi

const project = obj<RecentProject>({ path: ref, remotes: raw })
const safetyReason = obj<WorktreeSafetyReason>({ id: raw, sessionLocalId: ref })
const cleanupScope = obj<CleanupScope>({ id: ref, projectPath: ref, paths: list(ref) })
const evidence = obj<BrowserEvidence>({ sessionLocalId: ref, tabId: raw, consoleErrors: raw, networkErrors: raw })
const actionRun = obj<ActionRun>({
  id: ref, projectPath: ref, worktreePath: ref, actionId: raw, agentLocalId: ref, terminalId: ref, evidence: list(evidence),
})
const lifecycle = obj<LifecycleReport>({ copied: raw, runs: list(actionRun) })
const worktree = obj<WorktreeInfo>({ path: ref, setup: lifecycle })
const evaluationFields = { path: ref, projectPath: ref, createdBySession: ref, reasons: list(safetyReason) }
const evaluation = obj<WorktreeEvaluation>(evaluationFields)
const managedWorktree = obj<ManagedWorktree>(evaluationFields)
const cleanupEvidence = obj<CleanupEvidence>({
  feedback: raw,
  workers: list(obj<CleanupEvidence['workers'][number]>({ id: ref, workerSessionId: ref })),
  artifacts: raw,
})
const cleanupSession = obj<CleanupPlanSession>({
  localId: ref, agents: list(obj<CleanupPlanSession['agents'][number]>({ agentLocalId: ref })),
})
const cleanupPlan = obj<CleanupPlan>({
  scope: cleanupScope, projectPath: ref, sessions: list(cleanupSession), worktrees: list(evaluation), planId: ref, evidence: cleanupEvidence,
})
const cleanupWorktree = obj<CleanupWorktreeReport>({ path: ref, reasons: list(safetyReason), cleanup: lifecycle })
const cleanupReport = obj<CleanupReport>({
  handoff: raw, evidence: cleanupEvidence, runId: ref, scope: cleanupScope, stoppedSessions: list(ref),
  worktrees: list(cleanupWorktree), planCompleted: ref,
})
const cleanupRun = obj<CleanupRunSummary>({ id: ref, scope: cleanupScope, projectPath: ref, report: cleanupReport })
const cleanupOffer = obj<CleanupOffer>({ id: ref, scope: cleanupScope, projectPath: ref })
const cleanupOptions = obj<CleanupOptions>({ handoff: raw, forcePaths: list(ref), skipPaths: list(ref) })

const history = list(obj<NonNullable<Agent['transcriptHistory']>[number]>({ harnessId: raw, sdkSessionId: ref }))
const agent = obj<Agent>({
  handoff: raw, transcriptHistory: history, localId: ref, sessionLocalId: ref, sdkSessionId: ref, harnessId: raw, roleId: raw,
})
const session = obj<Session>({
  remoteParent: raw, remoteChildren: raw,
  localId: ref, parentSessionId: ref, projectPath: ref, worktreePath: ref, harnessId: raw, agencyId: raw, workItem: raw,
  planState: raw,
})
const startSession = obj<StartSessionParams>({
  localId: ref, agentLocalId: ref, sessionLocalId: ref, projectPath: scope, worktreePath: ref, harnessId: raw, disallowedTools: raw,
  roleId: raw, agencyId: raw, workItem: raw, resumeSdkSessionId: ref, initialAttachments: raw, mcpServerIds: raw,
})
const queued = obj<QueuedMessage>({ id: ref, agentLocalId: ref, sessionLocalId: ref, attachmentNames: raw })
const usageHold = obj<UsageLimitHold>({ sessionId: ref, agentLocalId: ref })
const sessionTerminal = obj<SessionTerminal>({ id: ref, cwd: ref })
const agencyInstance = obj<AgencyInstance>({
  instanceId: ref, agencyId: raw, projectPath: ref, worktreePath: ref,
  sessions: list(obj<AgencyInstanceSession>({ localId: ref, sessionLocalId: ref, roleId: raw, instanceId: raw, harnessId: raw })),
})
const role = obj<Role>({ id: raw, path: ref, harnessId: raw, policy: raw })
const agency = obj<Agency>({ id: raw, path: ref, roles: raw, flows: raw, entryPoints: raw, layout: raw })
const skill = obj<Skill>({ id: raw, projectPath: ref, path: ref, locations: list(ref), harnessIds: raw })
const command = obj<SlashCommand>({ id: raw, projectPath: ref, path: ref, locations: list(ref), harnessIds: raw })
const diffSource = obj<DiffSource>({ agent: ref })
const reviewNote = obj<ReviewNote>({ id: ref, sessionLocalId: ref, agentLocalId: ref, worktreePath: ref, source: diffSource })
const planFields = { workItem: raw, agencyId: raw, sessionIds: list(ref), steps: raw }
const plan = obj<Plan>({ id: ref, ...planFields })
const progress = obj<ProgressReport>({ planId: ref, sessionLocalId: ref, agentLocalId: ref, stepId: raw })
const review = obj<PushReview>({ id: ref, sessionLocalId: ref, agentLocalId: ref, planId: ref, findings: raw })
const planJob = obj<PlanJob>({ sessionLocalId: ref, stepId: raw, latestProgress: progress, latestReview: review })
const actionsState = obj<ProjectActionsState>({ projectPath: ref, actions: raw, environments: raw, issues: raw, files: raw })
export const ENVIRONMENT = obj<EnvironmentInfo>({ id: ref, projectPath: ref, recipeId: raw, destination: raw, lastCheck: raw })
const destroyPreview = obj<EnvironmentDestroyPreview>({ id: ref, repositories: raw })
const approval = obj<Approval>({ id: ref, agentLocalId: ref, sessionLocalId: ref, request: raw, optionId: raw })
const usageSession = obj<UsageSessionRow>({ harnessId: raw, sessionId: ref, cwd: ref, totals: raw, localSessionId: ref })

/** Where the refs are in every runtime channel. A channel missing here does not compile. */
export const RUNTIME_ROUTES: Record<RuntimeChannelKey, RuntimeRoute> = {
  workflowsInspect: byRef<Api['workflows']['inspect']>([ref], obj<WorkflowOverview>({
    definitions: raw,
    approvals: list(obj<WorkflowOverview['approvals'][number]>({ id: raw, inputs: raw, parentSessionId: ref })),
    runs: list(obj<WorkflowOverview['runs'][number]>({ id: ref, workflowId: raw, planId: ref, trigger: raw, steps: raw })),
  })),
  workflowsConfigure: byRef<Api['workflows']['configure']>([ref, raw, obj<WorkflowApproval>({ inputs: raw, parentSessionId: ref })], raw),
  workflowsGates: byRuntime<Api['workflows']['gates']>([], list(obj<WorkflowGate>({ runId: ref, stepId: raw, projectPath: ref }))),
  workflowsDecide: byRef<Api['workflows']['decide']>([ref, raw, raw, raw], raw),
  workflowsCancel: byRef<Api['workflows']['cancel']>([ref], raw),
  workflowsStart: byRef<Api['workflows']['start']>([ref, raw, raw, ref], ref),
  harnessUpdatesGetState: byRuntime<Api['harnessUpdates']['getState']>([], raw),
  harnessUpdatesCheck: byRuntime<Api['harnessUpdates']['check']>([], raw),
  harnessUpdatesRun: byRuntime<Api['harnessUpdates']['update']>([raw], raw),
  projectsAdd: byRef<Api['projects']['add']>([ref], project),
  projectsBrowseFolders: byRuntime<Api['projects']['browseFolders']>([raw, raw], raw),
  projectsCheckFolder: byRef<Api['projects']['checkFolder']>([ref], obj<ProjectFolderCheck>({ path: ref })),
  projectsRemove: byRef<Api['projects']['remove']>([ref], raw),
  projectsList: byRuntime<Api['projects']['list']>([], list(project)),
  projectsReorder: byRuntime<Api['projects']['reorder']>([list(ref)], raw),
  projectsGetFocused: byRuntime<Api['projects']['getFocused']>([], project),
  projectsSetFocused: byRef<Api['projects']['setFocused']>([scope], raw),
  projectsGetPinnedBranches: byRef<Api['projects']['getPinnedBranches']>([ref], raw),
  projectsSetPinnedBranches: byRef<Api['projects']['setPinnedBranches']>([ref, raw], raw),
  projectsRename: byRef<Api['projects']['rename']>([ref, raw, raw], project),
  projectsUpdate: byRef<Api['projects']['update']>([ref, raw, ref], project),
  projectsClone: byRef<Api['projects']['clone']>([obj<CloneProjectParams>({ parentDir: ref })], project),
  projectsCreate: byRef<Api['projects']['create']>([obj<CreateProjectParams>({ parentDir: ref })], project),
  projectRecentList: byRuntime<Api['project']['recent']['list']>([], list(project)),
  projectRecentRemove: byRef<Api['project']['recent']['remove']>([ref], raw),
  sessionsSearchBatch: byRef<Api['sessions']['searchBatch']>([list(obj<SearchTarget>({ sessionId: ref, projectPath: scope, harnessId: raw })), raw], list(obj<SearchHit>({ sessionId: ref, agentId: ref }))),
  sessionsSearchMessages: byRef<Api['sessions']['searchMessages']>([scope, ref, raw, raw], raw),
  sessionsList: byRef<Api['sessions']['list']>([scope], list(obj<SessionSummary>({ harnessId: raw, id: ref, path: ref }))),
  sessionsRead: byRef<Api['sessions']['read']>([scope, ref, raw, raw], obj<SessionTranscript>({
    id: ref, path: ref, projectPath: ref, versions: raw, events: raw, matches: raw,
  })),
  sessionsReadSubagent: byRef<Api['sessions']['readSubagent']>([scope, ref, raw, raw], raw),
  sessionStart: byRef<Api['sessions']['start']>([startSession], ref),
  sessionInput: byRef<Api['sessions']['sendInput']>([ref, raw, raw], raw),
  sessionSteerInput: byRef<Api['sessions']['steerInput']>([ref, raw, raw], raw),
  sessionListQueued: byRef<Api['sessions']['listQueued']>([ref], list(queued)),
  sessionRemoveQueued: byRef<Api['sessions']['removeQueued']>([ref], raw),
  sessionSteerQueued: byRef<Api['sessions']['steerQueued']>([ref], raw),
  sessionUpdateQueued: byRef<Api['sessions']['updateQueued']>([ref, raw], raw),
  sessionSendQueuedNow: byRef<Api['sessions']['sendQueuedNow']>([ref], raw),
  sessionInterrupt: byRef<Api['sessions']['interrupt']>([ref], raw),
  sessionTerminate: byRef<Api['sessions']['terminate']>([ref], raw),
  taskCleanupPreview: byRef<Api['taskCleanup']['preview']>([cleanupScope], cleanupPlan),
  taskCleanupExecute: byRef<Api['taskCleanup']['execute']>([cleanupScope, cleanupOptions], cleanupReport),
  taskCleanupRuns: byRuntime<Api['taskCleanup']['runs']>([], list(cleanupRun)),
  taskCleanupWorktrees: byRef<Api['taskCleanup']['worktrees']>([ref], list(managedWorktree)),
  taskCleanupOffers: byRuntime<Api['taskCleanup']['offers']>([], list(cleanupOffer)),
  taskCleanupDismissOffer: byRef<Api['taskCleanup']['dismissOffer']>([ref], raw),
  worktreesHistory: byRef<Api['worktrees']['history']>([ref], raw),
  worktreesCommonBase: byRef<Api['worktrees']['commonBase']>([ref, raw], raw),
  worktreesExportWorkspace: byRef<Api['worktrees']['exportWorkspace']>([ref, raw], raw),
  worktreesRestoreWorkspace: byRef<Api['worktrees']['restoreWorkspace']>([ref, raw], worktree),
  worktreesList: byRef<Api['worktrees']['list']>([ref], list(worktree)),
  worktreesCreate: byRef<Api['worktrees']['create']>([ref, raw], worktree),
  worktreesRemove: byRef<Api['worktrees']['remove']>([ref, ref, raw], obj<RemoveWorktreeResult>({ cleanup: lifecycle })),
  worktreesGitDiffStat: byRef<Api['worktrees']['gitDiffStat']>([ref, raw], raw),
  rolesList: byRef<Api['roles']['list']>([scope], list(role)),
  rolesSave: byRef<Api['roles']['save']>([raw, scope, raw], role),
  rolesRemove: byRef<Api['roles']['remove']>([raw, scope, raw], raw),
  rolesGenerate: byRuntime<Api['roles']['generate']>([raw], raw),
  agenciesList: byRef<Api['agencies']['list']>([scope], list(agency)),
  agenciesSave: byRef<Api['agencies']['save']>([raw, scope, raw], agency),
  agenciesRemove: byRef<Api['agencies']['remove']>([raw, scope, raw], raw),
  agenciesStart: byRef<Api['agencies']['start']>([obj<StartAgencyParams>({
    projectPath: scope, agencyId: raw, initialAttachments: raw, harnessId: raw, workItem: raw,
  })], agencyInstance),
  skillsList: byRef<Api['skills']['list']>([ref], list(skill)),
  skillsInstall: byRef<Api['skills']['install']>([ref, raw, raw, raw, raw], raw),
  skillsPreview: byRef<Api['skills']['preview']>([ref, raw], raw),
  skillsPreviewPackage: byRef<Api['skills']['previewPackage']>([ref, raw, raw], raw),
  skillsRemove: byRef<Api['skills']['remove']>([ref, skill], raw),
  skillsRemoveMany: byRef<Api['skills']['removeMany']>([ref, list(skill)], obj<RemoveSkillsResult>({
    removed: list(ref), failed: list(obj<RemoveSkillsResult['failed'][number]>({ path: ref })),
  })),
  skillsAdopt: byRef<Api['skills']['adopt']>([ref, skill], raw),
  skillsGenerate: byRuntime<Api['skills']['generate']>([raw], raw),
  skillsSave: byRef<Api['skills']['save']>([ref, raw, raw, raw], skill),
  commandsList: byRef<Api['commands']['list']>([ref], list(command)),
  commandsListInvocables: byRef<Api['commands']['listInvocables']>([scope, raw], raw),
  commandsGenerate: byRuntime<Api['commands']['generate']>([raw], raw),
  commandsSave: byRef<Api['commands']['save']>([raw, ref, raw, raw, command], command),
  commandsRemove: byRef<Api['commands']['remove']>([ref, command], raw),
  commandsAdopt: byRef<Api['commands']['adopt']>([ref, command], raw),
  remotesDetect: byRef<Api['remotes']['detect']>([ref], raw),
  sessionsAssignmentActivity: byRef<Api['sessions']['assignmentActivity']>([ref], list(obj<AssignmentActivity>({ id: ref, workerSessionId: ref, remote: raw }))),
  sessionsListPersisted: byRef<Api['sessions']['listPersisted']>([scope], list(session)),
  sessionsGetByLocalId: byRef<Api['sessions']['getByLocalId']>([ref], session),
  sessionsResumeInTerminal: byRef<Api['sessions']['resumeInTerminal']>([ref], sessionTerminal),
  sessionsTerminalOwners: byRuntime<Api['sessions']['terminalOwners']>([], list(obj<SessionTerminalOwner>({ id: ref, cwd: ref, sessionId: ref }))),
  sessionsResumeInChat: byRef<Api['sessions']['resumeInChat']>([ref], raw),
  sessionsResume: byRef<Api['sessions']['resume']>([ref], ref),
  sessionsDeletePersisted: byRef<Api['sessions']['deletePersisted']>([ref], raw),
  sessionsTouchPersisted: byRef<Api['sessions']['touchPersisted']>([ref], raw),
  sessionsReopen: byRef<Api['sessions']['reopen']>([ref, obj<HistoricalSessionSource>({ sdkSessionId: ref, projectPath: scope, harnessId: raw })], agent),
  sessionsContextImage: byRef<Api['sessions']['contextImage']>([ref, raw], raw),
  sessionsPreviewContext: byRef<Api['sessions']['previewContext']>([ref, raw, raw], raw),
  sessionsSaveContext: byRef<Api['sessions']['saveContext']>([ref, raw], raw),
  sessionsSetModel: byRef<Api['sessions']['setModel']>([ref, raw, raw, raw], raw),
  sessionsSetResponseLanguage: byRef<Api['sessions']['setResponseLanguage']>([ref, raw], raw),
  sessionsSetEffort: byRef<Api['sessions']['setEffort']>([ref, raw], raw),
  sessionsSetPermissionMode: byRef<Api['sessions']['setPermissionMode']>([ref, raw], raw),
  sessionsListUsageLimitHolds: byRuntime<Api['sessions']['listUsageLimitHolds']>([], list(usageHold)),
  sessionsSetUsageLimitAutoContinue: byRef<Api['sessions']['setUsageLimitAutoContinue']>([ref, raw], usageHold),
  sessionsContinueAfterUsageLimit: byRef<Api['sessions']['continueAfterUsageLimit']>([ref], raw),
  sessionsDismissError: byRef<Api['sessions']['dismissError']>([ref], raw),
  sessionsDeleteHistorical: byRef<Api['sessions']['deleteHistorical']>([scope, ref], raw),
  sessionsDeleteAllHistorical: byRef<Api['sessions']['deleteAllHistorical']>([scope], raw),
  sessionsDeleteAllPersisted: byRef<Api['sessions']['deleteAllPersisted']>([scope], raw),
  sessionsGetAgents: byRef<Api['sessions']['getAgents']>([ref], list(agent)),
  sessionsListTrackedSdkIds: byRef<Api['sessions']['listTrackedSdkIds']>([scope], list(ref)),
  sessionsAddAgent: byRef<Api['sessions']['addAgent']>([ref, raw], ref),
  sessionsReconnectMcp: byRef<Api['sessions']['reconnectMcp']>([ref], raw),
  sessionsEditAndRerun: byRef<Api['sessions']['editAndRerun']>([ref, raw, raw, raw, raw], raw),
  sessionsUndoEditAndRerun: byRef<Api['sessions']['undoEditAndRerun']>([ref], raw),
  sessionsGeneratePrediction: byRef<Api['sessions']['generatePrediction']>([obj<ComposerPredictionRequest>({
    agentLocalId: ref, sourceEventId: raw, messages: raw,
  })], raw),
  sessionsCancelPrediction: byRef<Api['sessions']['cancelPrediction']>([ref], raw),
  agenciesResume: byRef<Api['agencies']['resume']>([ref], agencyInstance),
  agenciesSetFallbackModel: byRef<Api['agencies']['setFallbackModel']>([ref, raw], raw),
  reviewNotesList: byRef<Api['reviewNotes']['list']>([ref], list(reviewNote)),
  reviewNotesAdd: byRef<Api['reviewNotes']['add']>([obj<NewReviewNote>({
    sessionLocalId: ref, agentLocalId: ref, worktreePath: ref, source: diffSource,
  })], reviewNote),
  reviewNotesStatus: byRef<Api['reviewNotes']['status']>([ref, ref, raw], raw),
  reviewNotesCompose: byRef<Api['reviewNotes']['compose']>([ref, list(ref)], raw),
  diffsRevert: byRef<Api['diffs']['revert']>([ref, ref, raw], raw),
  diffsGet: byRef<Api['diffs']['get']>([ref, diffSource], raw),
  diffsTurns: byRef<Api['diffs']['turns']>([ref], list(obj<TurnSnapshot>({ agentLocalId: ref, worktreePath: ref }))),
  diffsCommits: byRef<Api['diffs']['commits']>([ref, raw], raw),
  gitGetBranch: byRef<Api['git']['getBranch']>([ref], raw),
  gitGetStatus: byRef<Api['git']['getStatus']>([ref], raw),
  gitStageFiles: byRef<Api['git']['stageFiles']>([ref, raw], raw),
  gitUnstageFiles: byRef<Api['git']['unstageFiles']>([ref, raw], raw),
  gitCommit: byRef<Api['git']['commit']>([ref, raw], raw),
  gitPush: byRef<Api['git']['push']>([ref], raw),
  gitPull: byRef<Api['git']['pull']>([ref], raw),
  gitCreateBranch: byRef<Api['git']['createBranch']>([ref, raw], raw),
  gitListBranches: byRef<Api['git']['listBranches']>([ref], list(obj<BranchInfo>({ worktreePath: ref }))),
  gitIsRepo: byRef<Api['git']['isRepo']>([ref], raw),
  gitSwitchBranch: byRef<Api['git']['switchBranch']>([ref, raw, raw], raw),
  gitSwitchBranchCreate: byRef<Api['git']['switchBranchCreate']>([ref, raw, raw], raw),
  gitSuggestCommits: byRef<Api['git']['suggestCommits']>([ref], raw),
  gitPullRequestContext: byRef<Api['git']['pullRequestContext']>([ref], raw),
  gitPushForPullRequest: byRef<Api['git']['pushForPullRequest']>([ref, raw, raw, raw], raw),
  gitSuggestPullRequest: byRef<Api['git']['suggestPullRequest']>([ref, ref, raw], raw),
  fsListDirectory: byRef<Api['fs']['listDirectory']>([ref], list(obj<FsEntry>({ path: ref }))),
  fsReadFile: byRef<Api['fs']['readFile']>([ref, looseRef], raw),
  fsSearchFiles: byRef<Api['fs']['searchFiles']>([ref, raw, raw], raw),
  plansList: byRef<Api['plans']['list']>([ref], list(plan)),
  plansGet: byRef<Api['plans']['get']>([ref, ref], plan),
  plansCreate: byRef<Api['plans']['create']>([ref, obj<PlansCreateInput>(planFields)], plan),
  plansUpdate: byRef<Api['plans']['update']>([ref, ref, obj<PlansUpdateInput>({ ...planFields, stepId: raw, stepPatch: raw })], plan),
  plansDelete: byRef<Api['plans']['delete']>([ref, ref], raw),
  plansListJobs: byRef<Api['plans']['listJobs']>([ref, ref], list(planJob)),
  plansLinkSession: byRef<Api['plans']['linkSession']>([ref, ref, ref, raw], raw),
  policyGet: byRef<Api['policy']['get']>([raw, scope], raw),
  policySave: byRef<Api['policy']['save']>([raw, scope, raw], raw),
  policyAddRule: byRef<Api['policy']['addRule']>([raw, scope, raw], raw),
  policyTest: byRef<Api['policy']['test']>([raw, scope, raw], raw),
  projectActionsGet: byRef<Api['projectActions']['get']>([ref], actionsState),
  projectActionsSaveFile: byRef<Api['projectActions']['saveFile']>([ref, raw, raw], obj<SaveProjectConfigResult>({ state: actionsState, issues: raw })),
  projectActionsTrust: byRef<Api['projectActions']['trust']>([ref, raw], actionsState),
  projectActionsRevokeTrust: byRef<Api['projectActions']['revokeTrust']>([ref], actionsState),
  projectActionsRun: byRef<Api['projectActions']['run']>(
    [obj<RunProjectActionInput>({ projectPath: ref, worktreePath: ref, actionId: raw })],
    obj<RunProjectActionResult>({ run: actionRun, state: actionsState }),
  ),
  projectActionsCancel: byRef<Api['projectActions']['cancel']>([ref], raw),
  projectActionsListRuns: byRef<Api['projectActions']['listRuns']>(
    [obj<{ projectPath?: string; worktreePath?: string; limit?: number }>({ projectPath: ref, worktreePath: ref })],
    list(actionRun),
  ),
  environmentsList: byRuntime<Api['environments']['list']>([], list(ENVIRONMENT)),
  environmentsCheck: byRef<Api['environments']['check']>([ref], ENVIRONMENT),
  environmentsCancel: byRef<Api['environments']['cancel']>([ref], raw),
  environmentsSuspend: byRef<Api['environments']['suspend']>([ref], ENVIRONMENT),
  environmentsResume: byRef<Api['environments']['resume']>([ref], ENVIRONMENT),
  environmentsPreviewDestroy: byRef<Api['environments']['previewDestroy']>([ref], destroyPreview),
  environmentsDestroy: byRef<Api['environments']['destroy']>([ref, raw], obj<EnvironmentDestroyResult>({ preview: destroyPreview, environment: ENVIRONMENT })),
  environmentsForget: byRef<Api['environments']['forget']>([ref], raw),
  environmentsFindOrphans: byRef<Api['environments']['findOrphans']>([ref, raw], list(ENVIRONMENT)),
  approvalsList: byRuntime<Api['approvals']['list']>([obj<{ sessionLocalId?: string }>({ sessionLocalId: ref })], list(approval)),
  approvalsDecide: byRef<Api['approvals']['decide']>([obj<ApprovalDecisionInput>({ id: ref, optionId: raw })], approval),
  progressForSession: byRef<Api['progress']['forSession']>([ref], obj<SessionActivity>({
    planId: ref, progress: list(progress), reviews: list(review),
  })),
  usageGetSummary: byRuntime<Api['usage']['getSummary']>([obj<UsageSummaryRequest>({ projectPath: ref })], raw),
  usageGetScanStatus: byRuntime<Api['usage']['getScanStatus']>([], raw),
  usageGetLimits: byRuntime<Api['usage']['getLimits']>([raw], raw),
  usageGetModelDetail: byRuntime<Api['usage']['getModelDetail']>(
    [obj<UsageModelDetailRequest>({ harnessId: raw, projectPath: ref })],
    obj<UsageModelDetail>({ totals: raw, costByType: raw, topProjects: raw, sessions: list(usageSession) }),
  ),
  usageStorage: byRuntime<Api['usage']['storage']>([raw], raw),
  usageGetRetention: byRuntime<Api['usage']['getRetention']>([], raw),
  usageSetRetention: byRuntime<Api['usage']['setRetention']>([raw], raw),
  usageRescan: byRuntime<Api['usage']['rescan']>([], raw),
  pricingGetTable: byRuntime<Api['pricing']['getTable']>([], raw),
  pricingRefresh: byRuntime<Api['pricing']['refresh']>([], raw),
  modelsList: byRuntime<Api['models']['list']>([raw], raw),
  modelsRefresh: byRuntime<Api['models']['refresh']>([raw], raw),
  draftsGet: byRef<Api['drafts']['get']>([ref], raw),
  draftsSet: byRef<Api['drafts']['set']>([ref, raw, raw], raw),
  draftsClear: byRef<Api['drafts']['clear']>([ref], raw),
  statsGetAll: byRuntime<Api['stats']['getAll']>([], list(obj<SessionStatRow>({ sessionLocalId: ref }))),
  statsUpsert: byRef<Api['stats']['upsert']>([ref, raw, raw, raw, raw], raw),
  statsImportLegacy: byRuntime<Api['stats']['importLegacy']>([list(obj<SessionStatRow>({ sessionLocalId: ref }))], raw),
  harnessListAdapters: byRuntime<Api['harness']['list']>([], raw),
  harnessGetActive: byRuntime<Api['harness']['getActive']>([], raw),
  harnessSetActive: byRuntime<Api['harness']['setActive']>([raw], raw),
  harnessAuth: byRuntime<Api['harness']['auth']>([], raw),
  harnessConfigGet: byRuntime<Api['harness']['getConfiguration']>([raw], raw),
  harnessConfigSet: byRuntime<Api['harness']['setConfiguration']>([raw, raw], raw),
  harnessConfigSecretSet: byRuntime<Api['harness']['setSecret']>([raw, raw, raw], raw),
  harnessConfigSecretDelete: byRuntime<Api['harness']['deleteSecret']>([raw, raw], raw),
  harnessAuthAction: byRuntime<Api['harness']['authenticate']>([raw], raw),
  terminalCreate: byRef<Api['terminal']['create']>([ref], ref),
  terminalAttach: byRef<Api['terminal']['attach']>([ref], raw),
  terminalSendInput: byRef<Api['terminal']['sendInput']>([ref, raw], raw),
  terminalResize: byRef<Api['terminal']['resize']>([ref, raw, raw], raw),
  terminalDestroy: byRef<Api['terminal']['destroy']>([ref], raw),
  terminalKill: byRef<Api['terminal']['kill']>([ref], raw),
  resetExecute: byRuntime<Api['reset']['execute']>(
    [obj<ResetRequest>({ projectDefinitions: obj<NonNullable<ResetRequest['projectDefinitions']>>({ projectPath: ref }) })],
    raw,
  ),
  // Tokens, devices, and codes are only named next to the runtime that issued them.
  remoteGetState: byRuntime<Api['remote']['getState']>([], raw),
  remoteConfigure: byRuntime<Api['remote']['configure']>([raw, raw], raw),
  remoteSetRelay: byRuntime<Api['remote']['setRelay']>([raw], raw),
  remoteRegenerateCertificate: byRuntime<Api['remote']['regenerateCertificate']>([], raw),
  remoteListTokens: byRuntime<Api['remote']['listTokens']>([], raw),
  remoteIssueToken: byRuntime<Api['remote']['issueToken']>([raw], raw),
  remoteRevokeToken: byRuntime<Api['remote']['revokeToken']>([raw], raw),
  remoteCreatePairingCode: byRuntime<Api['remote']['createPairingCode']>([raw], raw),
  remoteCancelPairingCode: byRuntime<Api['remote']['cancelPairingCode']>([raw], raw),
  remoteListDevices: byRuntime<Api['remote']['listDevices']>([], raw),
  remoteRevokeDevice: byRuntime<Api['remote']['revokeDevice']>([raw], raw),
  remoteListAudit: byRuntime<Api['remote']['listAudit']>([raw], raw),
  devRunMigrations: byRuntime<NonNullable<Api['dev']>['runMigrations']>([], raw),
}

/** Where the refs are in every event payload. */
export const RUNTIME_EVENT_SHAPES: { [K in keyof RuntimeTopics]: Shape<RuntimeTopics[K]> } = {
  'session.created': obj<{ sessionLocalId: string }>({ sessionLocalId: ref }),
  'session.deleted': obj<{ sessionLocalId: string }>({ sessionLocalId: ref }),
  'session.event': obj<LiveSessionEvent>({ sessionId: ref, agentLocalId: ref, message: raw }),
  'session.status': obj<LiveSessionStatusUpdate>({
    target: obj<NonNullable<LiveSessionStatusUpdate['target']>>({ harnessId: raw, sdkSessionId: ref, transcriptHistory: history, handoff: raw }),
    sessionId: ref, agentLocalId: ref, sdkSessionId: ref, usageLimit: usageHold,
  }),
  'session.stats': obj<LiveSessionStats>({
    turnUsage: obj<LiveSessionStats['turnUsage']>({ sessionId: ref, agentLocalId: ref }),
  }),
  'session.queue': obj<QueuedMessagesUpdate>({ sessionLocalId: ref, agentLocalId: ref, messages: list(queued) }),
  'agency.scaling': obj<AgencyScalingUpdate>({ agencyInstanceId: ref, roleId: raw }),
  'approvals.changed': obj<ApprovalsChangedEvent>({ sessionLocalId: ref, approvalId: ref }),
  'terminal.data': obj<{ id: string; data: string }>({ id: ref }),
  'models.changed': raw,
  'projectActions.run': actionRun,
  'projectActions.notice': obj<ProjectActionNotice>({ projectPath: ref, worktreePath: ref, actionId: raw, run: actionRun }),
  'projectActions.output': obj<{ runId: string; chunk: string }>({ runId: ref }),
  'environments.changed': list(ENVIRONMENT),
  'cleanup.offer': cleanupOffer,
  'cleanup.attention': cleanupOffer,
  'cleanup.progress': obj<CleanupProgressEvent>({ runId: ref, path: ref }),
  'harnessUpdates.state': raw,
  'usage.limits': raw,
  'usage.scan': raw,
  'plans.updated': obj<{ projectPath: string; id: string }>({ projectPath: ref, id: ref }),
  'plans.progress': obj<ProgressUpdatedEvent>({ sessionLocalId: ref, planId: ref }),
  'commands.changed': raw,
  'projects.changed': raw,
  'mobile.push': raw,
  'mobile.sessionsChanged': raw,
  // A plugin view belongs to the machine the event names, and knows its raw ids.
  'plugin.ui': raw,
  'plugin.event': raw,
  'settings.changed': raw,
}
