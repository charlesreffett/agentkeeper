import { cloneProject } from '../project-clone'
import { workspaceHistory, workspaceBase, exportWorkspace, restoreWorkspace } from '../workspace-transfer'
import { inboundAssignment } from '../remote-workers'
import { remoteAssignment, remoteChildrenByParent, returnedCode } from '../remote-assignments'
import { environments } from '../environments'
import { environmentHandlers } from '../environments/handlers'
import { terminalWorkspaces, withChatWriter } from '../session-ownership'
import { listAssignments } from '../session-assignments'
import { configureAutomation } from '../workflows/automation'
import { startManualWorkflow, inspectWorkflows, workflowEngine } from '../workflows/runtime'
import { revertTurn } from '../turn-snapshots'
import * as reviewNotesService from '../review-notes'
import type { ReviewNote, NewReviewNote } from '../../shared/diffs'
import * as diffService from '../diff-service'
import type { DiffSource } from '../../shared/diffs'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import { watch as fsWatch } from 'node:fs'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import {
  IPC_CHANNELS,
  isGeneralProject,
  type AddAgentParams,
  type AppSettings,
  type Attachment,
  type ComposerPredictionRequest,
  type CreateProjectParams,
  type HarnessInfo,
  type HarnessAuthInfo,
  type HarnessConfigurationState,
  type PluginSource,
  type RecentProject,
  type HistoricalSessionSource,
  type StartSessionParams,
  type WorktreeRequest,
  type WorkItemCreateParams,
  type WorkItemStatus,
} from '../../shared/ipc-contract'
import { getDraft, setDraft, clearDraft } from '../drafts'
import { getAllStats, upsertStats, markStatsImported, isStatsImported, flushInProgressTokens } from '../stats'
import { manageStorage } from '../db/storage'
import { getRawSqlite, runMigrations } from '../db/index'
import type { WorkflowApproval } from '../../shared/ipc-contract'
import type { SessionStatRow, UsageModelDetail, UsageModelDetailRequest, UsageLimitsEntry, UsageLimitsRefresh, UsageRetentionInfo, UsageScanStatus, UsageSummary, UsageSummaryRequest } from '../../shared/ipc-contract'
import { getAllPricing, refreshFromLiteLLM } from '../pricing'
import { getUsageRetention, getUsageScanStatus, scanUsage, setUsageRetention } from '../usage/scanner'
import { getUsageModelDetail, getUsageSummary } from '../usage/summary'
import { getUsageLimits } from '../usage/limits'
import { getAvailableModels, refreshAvailableModels, getDefaultModel, invalidateAvailableModels, validateCustomModel } from '../models'
import { getCapabilities } from '../capabilities'
import { getPermissionModes } from '../permission-modes'
import { imageBlocks } from '../context-store'
import { refreshProjectRemotesSoon } from '../project-remotes'
import { detectProjectRemotes, recentProjectsStore } from '../store'
import { commit, createBranch, detectRemoteSources, getBranch, getStatus, isGitRepo, listBranches, pull, push, stageFiles, switchBranch, switchBranchCreate, unstageFiles } from '../git'
import { liveSessionBlocksBranchSwitch } from '../session-branch-policy'
import { suggestCommits, suggestPullRequest } from '../git-ai'
import { pullRequestContext, pushForPullRequest } from '../pull-request-git'
import { searchTranscript, readTranscriptPage } from '../transcript-pages'
import type { SearchTarget, TranscriptRequest } from '../../shared/ipc-contract'
import { listSessions, readSession, readSubagent, deleteHistoricalSession, deleteAllHistoricalSessions } from '../sessions'
import { broadcastStatus, setTeamResolver, previewContext, saveContext, resumeSession, startSession, setModel, setEffort, setResponseLanguage, setPermissionMode, isSessionActive, reconnectSessionMcp, setDefaultMcpFactoryResolver, editAndRerun, undoEditAndRerun, listQueued, removeQueued, updateQueued, listUsageLimitHolds, setUsageLimitAutoContinue, continueAfterUsageLimit, dismissSessionError, forgetSessionApprovals } from '../agent'
import { harnessSecrets } from '../secrets'
import { peerRequest } from '../peers'
import { PEER_REQUEST_METHOD } from '../../shared/runtime-protocol'
import * as remoteAccess from '../remote'
import * as remoteTokens from '../remote/tokens'
import { settingsStore } from '../settings'
import { RUNTIME_SETTINGS_METHODS, type RuntimeSettingsUpdate } from '../../shared/settings-ownership'
import { InternalError, t } from '../translate'
import { browseFolders, checkProjectFolder, requireProjectFolder } from '../project-folder'
import { createWorktree, getWorktreeRecord, gitDiffStat, listWorktrees, removeWorktree } from '../worktrees'
import { dismissCleanupOffer, executeCleanup, listCleanupOffers, listCleanupRuns, listManagedWorktrees, previewCleanup } from '../task-cleanup'
import type { CleanupOptions, CleanupScope } from '../../shared/ipc-contract'
import { readFileWithin } from '../file-reader'
import { isKnownSearchRoot, searchFiles } from '../fs-search'
import { deleteRole, generateRoleContent, listRoles, saveRole } from '../roles'
import { addPolicyRule, evaluateCommand, loadCommandPolicy, readPolicyFile, toTestResult, writePolicyFile, type EditableScope } from '../command-policy'
import { deleteAgency, listAgencies, saveAgency } from '../agencies'
import { sessionNames } from '../session-names'
import { roleRuntime, ensureRoleRuntime, isAgencyRuntimeActive, resumeAgency, startAgency, createProjectMcp, createOrchestratorMcp } from '../orchestrator'
import { reopenHistoricalSession } from '../session-reopen'
import { resumeInTerminal, terminalOwners, resumeInChat } from '../session-terminal'
import * as sessionRegistry from '../session-registry'
import { executeReset } from '../reset'
import { previewPackage } from '../skill-package-preview'
import { adoptSkill, generateSkillContent, installSkill, listSkills, previewSkills, removeSkill, removeSkills, saveSkill } from '../skills'
import { adoptCommand, listCommands, removeCommand, saveCommand, generateCommandContent } from '../commands'
import { listInvocables } from '../invocables'
import { listPlans, getPlan, createPlan, updatePlan, deletePlan, removeSessionFromPlans, removeAllSessionsFromPlans, linkSessionToPlan, broadcastPlanUpdated } from '../plans'
import { listPlanJobs, sessionActivity } from '../plan-orchestration'
import { harnessRegistry, getHarness } from '../harness/index'
import { attachTerminal, createTerminal, killTerminal, resizeTerminal, writeTerminal } from '../terminal'
import { checkHarnessUpdates, getHarnessUpdatesState, onHarnessUpdateSettingsChanged, updateHarness } from '../harness-updates'
import { cancelComposerPrediction, generateComposerPrediction } from '../composer-predictions'
import type {
  IssueRemoteTokenInput,
  CreatePairingCodeInput,
  RemoteClient,
  RemoteEndpointSettings,
  AgencyDraft,
  ApprovalDecisionInput,
  PolicyRule,
  AgencyScope,
  FsEntry,
  PermissionMode,
  PlansCreateInput,
  PlansUpdateInput,
  ResetRequest,
  RoleEffort,
  RoleDraft,
  RoleScope,
  Skill,
  SkillApproval,
  SlashCommand,
  StartAgencyParams,
  SwitchBranchOptions,
  SwitchResult,
  RunProjectActionInput,
  RunProjectActionResult,
} from '../../shared/ipc-contract'
import {
  cancelRun,
  getProjectActionsState,
  listRuns as listActionRuns,
  revokeProjectTrust,
  saveProjectConfig,
  startAction,
  trustProject,
} from '../project-actions'
import { TrustRequiredError } from '../project-trust'
import { emit } from './events'
import { runtimeInfo, runtimePaths } from './environment'
import {
  decideApproval,
  interruptSessionTurn,
  listPendingApprovals,
  sendSessionInput,
  sendSessionQueuedNow,
  startSessionWithSelections,
  steerQueuedMessage,
  steerSessionInput,
  terminateChatSession,
} from './session-api'
import { isResponseLanguage } from '../../shared/session-language'

async function isSearchableRoot(root: string): Promise<boolean> {
  const projects = recentProjectsStore.list().filter((p) => !isGeneralProject(p.path))
  if (isKnownSearchRoot(root, os.homedir(), projects.map((project) => project.path), sessionRegistry.listAllSessions())) return true
  for (const project of projects) {
    const worktrees = await listWorktrees(project.path).catch(() => [])
    if (worktrees.some((w) => path.resolve(w.path) === root)) return true
  }
  return false
}

// The renderer names the directory; only the checkout and its own worktrees
// may run that project's commands.
async function assertProjectWorktree(projectPath: string, worktreePath: string): Promise<string> {
  const target = path.resolve(worktreePath)
  if (target === path.resolve(projectPath)) return target
  const known = await listWorktrees(projectPath)
  if (!known.some((wt) => path.resolve(wt.path) === target)) {
    throw new Error(t('errors.projectActions.notAWorktree', { path: worktreePath }))
  }
  return target
}

async function withPlainError<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    console.error(`[ipc] ${label} failed:`, err)
    throw new Error(err instanceof Error ? err.message : String(err))
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RuntimeHandler = (...args: any[]) => unknown

/**
 * Every runtime-owned IPC channel, keyed by channel name. The local socket
 * server dispatches JSON-RPC requests here; the desktop router forwards the
 * renderer's `ipcRenderer.invoke` calls for these channels unchanged.
 */
export function createRuntimeHandlers(): Map<string, RuntimeHandler> {
  const handlers = new Map<string, RuntimeHandler>()
  const handle = (channel: string, handler: RuntimeHandler): void => { handlers.set(channel, handler) }

  handle(IPC_CHANNELS.workflowsInspect, (projectPath: string) => { return inspectWorkflows(projectPath) })
  handle(IPC_CHANNELS.workflowsConfigure, (projectPath: string, id: string, options: WorkflowApproval | null) => configureAutomation(projectPath, id, options))
  handle(IPC_CHANNELS.workflowsGates, () => workflowEngine.waitingGates())
  handle(IPC_CHANNELS.workflowsDecide, (runId: string, stepId: string, attempt: number, approved: boolean) => { if (typeof approved !== 'boolean' || !Number.isInteger(attempt)) return false; return workflowEngine.decideGate(runId, stepId, attempt, approved) })
  handle(IPC_CHANNELS.workflowsCancel, (runId: string) => { return workflowEngine.cancel(runId) })
  handle(IPC_CHANNELS.workflowsStart, (projectPath: string, id: string, inputs: Record<string, unknown>, parentSessionId?: string) => {
    return startManualWorkflow(projectPath, id, inputs, parentSessionId)
  })
  handle(IPC_CHANNELS.harnessUpdatesGetState, () => getHarnessUpdatesState())
  handle(IPC_CHANNELS.harnessUpdatesCheck, () => checkHarnessUpdates())
  handle(IPC_CHANNELS.harnessUpdatesRun, (harnessId: string) => { return updateHarness(String(harnessId)) })
  handle(IPC_CHANNELS.projectsBrowseFolders, (folder: string, filter?: string) => browseFolders(folder, filter))
  handle(IPC_CHANNELS.projectsCheckFolder, (folder: string) => checkProjectFolder(folder))
  handle(IPC_CHANNELS.projectsAdd, async (requested: string) => {
    try {
      const projectPath = await requireProjectFolder(requested)
      const remotes = await detectProjectRemotes(projectPath)
      const existing = recentProjectsStore.list().find((p) => p.path === projectPath)
      const project: RecentProject = {
        path: projectPath,
        name: path.basename(projectPath),
        remotes: remotes ?? existing?.remotes ?? [],
        lastOpenedAt: Date.now(),
      }
      recentProjectsStore.add(project)
      // The command line adds projects too, so open apps have to hear of it.
      emit('projects.changed', {})
      return project
    } catch (err) {
      console.error('[ipc] projects:add failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  handle(IPC_CHANNELS.projectsRemove, (projectPath: string) => {
    recentProjectsStore.remove(projectPath)
    emit('projects.changed', {})
  })
  handle(IPC_CHANNELS.projectsList, () => {
    refreshProjectRemotesSoon()
    return recentProjectsStore.list()
  })
  handle(IPC_CHANNELS.projectsReorder, (paths: string[]) => {
    recentProjectsStore.reorder(paths)
  })
  handle(IPC_CHANNELS.projectsGetFocused, () => {
    const focusedPath = recentProjectsStore.getFocused()
    if (!focusedPath) return null
    return recentProjectsStore.list().find((p) => p.path === focusedPath) ?? null
  })
  handle(IPC_CHANNELS.projectsSetFocused, (projectPath: string | null) => {
    recentProjectsStore.setFocused(projectPath)
  })
  handle(IPC_CHANNELS.projectsGetPinnedBranches, (projectPath: string) => {
    return recentProjectsStore.getPinnedBranches(projectPath)
  })
  handle(IPC_CHANNELS.projectsSetPinnedBranches, (projectPath: string, branches: string[]) => {
    recentProjectsStore.setPinnedBranches(projectPath, branches)
  })
  handle(IPC_CHANNELS.projectsRename, (oldPath: string, newName: string, renameDir: boolean) => {
    try {
      return recentProjectsStore.rename(oldPath, newName, renameDir)
    } catch (err) {
      console.error('[ipc] projects:rename failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  handle(IPC_CHANNELS.projectsUpdate, async (oldPath: string, name: string, sourcePath: string) => {
    try {
      const trimmedName = name.trim()
      if (!trimmedName) throw new Error(t('errors.ipc.projectNameIsRequired'))
      sourcePath = await requireProjectFolder(sourcePath)
      const remotes = await detectProjectRemotes(sourcePath)
      return recentProjectsStore.update(oldPath, {
        path: sourcePath,
        name: trimmedName,
        remotes: remotes ?? recentProjectsStore.list().find((p) => p.path === sourcePath)?.remotes ?? [],
        lastOpenedAt: Date.now(),
      })
    } catch (err) {
      console.error('[ipc] projects:update failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  handle(IPC_CHANNELS.projectsCreate, async (params: CreateProjectParams) => {
    const projectPath = path.join(params.parentDir, params.dirName)
    try {
      await fs.access(projectPath)
      throw new Error(t('errors.ipc.directoryAlreadyExists', { projectPath }))
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    await fs.mkdir(projectPath, { recursive: true })
    await fs.mkdir(path.join(projectPath, '.agentkeeper'), { recursive: true })
    const remotes = await detectProjectRemotes(projectPath)
    const project: RecentProject = {
      path: projectPath,
      name: params.name,
      remotes: remotes ?? [],
      lastOpenedAt: Date.now(),
    }
    recentProjectsStore.add(project)
    return project
  })
  handle(IPC_CHANNELS.projectsClone, cloneProject)
  handle(IPC_CHANNELS.projectRecentList, () =>
    recentProjectsStore.list(),
  )
  handle(IPC_CHANNELS.projectRecentRemove, (p: string) => {
    recentProjectsStore.remove(p)
  })
  async function searchMessages(projectPath: string | null, sessionId: string, query: string, harnessId?: string) {
    const needle = query.trim().toLowerCase()
    if (needle.length > 1000) return null
    const session = sessionRegistry.getSession(sessionId)
    const targets = session
      ? sessionRegistry.listAgentsBySession(sessionId).flatMap(agent => [
          ...(agent.transcriptHistory ?? []).map(segment => ({ ...segment, agentId: agent.localId })),
          ...(agent.sdkSessionId ? [{ agentId: agent.localId, sdkSessionId: agent.sdkSessionId, harnessId: agent.harnessId ?? session.harnessId }] : []),
        ])
      : [{ sdkSessionId: sessionId, harnessId, agentId: undefined }]
    for (const target of targets) {
      const match = await searchTranscript(session?.worktreePath ?? session?.projectPath ?? projectPath, target.sdkSessionId, target.harnessId, needle)
      if (match) return { sessionId, snippet: match, agentId: target.agentId }
    }
    return null
  }
  handle(IPC_CHANNELS.sessionsSearchMessages, async (...args: Parameters<typeof searchMessages>) => (await searchMessages(...args))?.snippet ?? null)
  handle(IPC_CHANNELS.sessionsSearchBatch, async (targets: SearchTarget[], query: string) => {
    const matches = []
    for (const target of targets) {
      const hit = await searchMessages(target.projectPath, target.sessionId, query, target.harnessId).catch(() => null)
      if (hit) matches.push(hit)
    }
    return matches
  })
  handle(IPC_CHANNELS.sessionsList, (projectPath: string | null) =>
    listSessions(projectPath),
  )
  handle(IPC_CHANNELS.sessionsRead,
    (projectPath: string | null, sessionId: string, harnessId?: string, request?: TranscriptRequest) =>
      request ? readTranscriptPage(projectPath, sessionId, harnessId, request) : readSession(projectPath, sessionId, harnessId),
  )
  handle(IPC_CHANNELS.sessionsReadSubagent,
    (projectPath: string | null, sessionId: string, toolUseId: string, harnessId: string) => readSubagent(projectPath, sessionId, toolUseId, harnessId),
  )
  handle(IPC_CHANNELS.sessionStart, (params: StartSessionParams) =>
    withPlainError('session:start', () => startSessionWithSelections(params)))
  handle(IPC_CHANNELS.sessionInput, (sessionId: string, text: string, attachments?: Attachment[]) =>
    withPlainError('session:input', () => sendSessionInput(sessionId, text, attachments)))
  handle(IPC_CHANNELS.sessionSteerInput, (sessionId: string, text: string, attachments?: Attachment[]) =>
    withPlainError('session:steer-input', () => steerSessionInput(sessionId, text, attachments)))
  handle(IPC_CHANNELS.sessionListQueued, (sessionId: string) => listQueued(sessionId))
  handle(IPC_CHANNELS.sessionRemoveQueued, (id: string) => removeQueued(id))
  handle(IPC_CHANNELS.sessionSteerQueued, (id: string) => steerQueuedMessage(id))
  handle(IPC_CHANNELS.sessionUpdateQueued, (id: string, text: string) => updateQueued(id, text))
  handle(IPC_CHANNELS.sessionSendQueuedNow, (sessionId: string) => sendSessionQueuedNow(sessionId))
  handle(IPC_CHANNELS.sessionInterrupt, (sessionId: string) =>
    withPlainError('session:interrupt', () => interruptSessionTurn(sessionId)))
  handle(IPC_CHANNELS.sessionTerminate, (sessionId: string) =>
    withPlainError('session:terminate', () => terminateChatSession(sessionId)))
  handle(RUNTIME_SETTINGS_METHODS.get, () => settingsStore.state())
  handle(RUNTIME_SETTINGS_METHODS.update, (request: RuntimeSettingsUpdate) => {
    // Remote access changes only through `remote:configure`, which also applies it.
    const { mobileServer: _mobile, mcpEndpoint: _mcp, ...patch } = (request?.patch ?? {}) as Partial<AppSettings>
    const updated = settingsStore.update(patch, request?.baseRevision)
    if (patch.harnessBins || patch.customModels) {
      for (const id of new Set([
        ...Object.keys(patch.harnessBins ?? {}),
        ...Object.keys(patch.customModels ?? {}),
      ])) {
        invalidateAvailableModels(id)
        void refreshAvailableModels(id)
      }
    }
    if (patch.harnessBins || patch.harnessUpdateChecks !== undefined) onHarnessUpdateSettingsChanged()
    return updated
  })
  handle(IPC_CHANNELS.resetExecute, (request: ResetRequest) => withPlainError('reset:execute', async () => {
    const result = await executeReset(request)
    if (result.appSettingsCleared) await remoteAccess.resetRemoteAccess()
    return result
  }))
  handle(PEER_REQUEST_METHOD, peerRequest)
  handle(IPC_CHANNELS.remoteGetState, () => remoteAccess.getRemoteAccessState())
  handle(IPC_CHANNELS.remoteConfigure, (client: RemoteClient, settings: RemoteEndpointSettings) => remoteAccess.configureEndpoint(client, settings))
  handle(IPC_CHANNELS.remoteSetRelay, (link: string | null) => remoteAccess.setRelay(link === null ? null : String(link)))
  handle(IPC_CHANNELS.remoteRegenerateCertificate, () => remoteAccess.regenerateCertificate())
  handle(IPC_CHANNELS.remoteListTokens, () => remoteTokens.listTokens())
  handle(IPC_CHANNELS.remoteIssueToken, (input: IssueRemoteTokenInput) => remoteAccess.issueRemoteToken(input))
  handle(IPC_CHANNELS.remoteRevokeToken, (id: string) => remoteAccess.revokeRemoteToken(String(id)))
  handle(IPC_CHANNELS.remoteCreatePairingCode, (input: CreatePairingCodeInput) => remoteAccess.createPairingCode(input))
  handle(IPC_CHANNELS.remoteCancelPairingCode, (id: string) => remoteAccess.cancelPairingCode(String(id)))
  handle(IPC_CHANNELS.remoteListDevices, () => remoteAccess.listRemoteDevices())
  handle(IPC_CHANNELS.remoteRevokeDevice, (id: string) => remoteAccess.revokeRemoteDevice(String(id)))
  handle(IPC_CHANNELS.remoteListAudit, (limit?: number) => remoteTokens.listAudit(limit))

  // Worktrees
  handle(IPC_CHANNELS.taskCleanupPreview, (scope: CleanupScope) => previewCleanup(scope))
  handle(IPC_CHANNELS.taskCleanupExecute, (scope: CleanupScope, options?: CleanupOptions) => executeCleanup(scope, options))
  handle(IPC_CHANNELS.taskCleanupRuns, () => listCleanupRuns())
  handle(IPC_CHANNELS.taskCleanupWorktrees, (projectPath: string) => listManagedWorktrees(projectPath))
  handle(IPC_CHANNELS.taskCleanupOffers, () => listCleanupOffers())
  handle(IPC_CHANNELS.taskCleanupDismissOffer, (id: string) => dismissCleanupOffer(id))
  handle(IPC_CHANNELS.worktreesList,
    async (projectPath: string) => {
      try {
        return await listWorktrees(projectPath)
      } catch (err) {
        console.error('[ipc] worktrees:list failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.worktreesHistory, workspaceHistory)
  handle(IPC_CHANNELS.worktreesCommonBase, workspaceBase)
  handle(IPC_CHANNELS.worktreesExportWorkspace, exportWorkspace)
  handle(IPC_CHANNELS.worktreesRestoreWorkspace, restoreWorkspace)
  handle(IPC_CHANNELS.worktreesCreate,
    async (projectPath: string, options: WorktreeRequest) => {
      try {
        if ('sessionPrompt' in options) {
          const { title, branchRequest } = await sessionNames(options.sessionPrompt, options.harnessId)
          const wt = await createWorktree(projectPath, { baseRef: options.baseRef, branchRequest })
          return { ...wt, generatedTitle: title }
        }
        return await createWorktree(projectPath, options)
      } catch (err) {
        console.error('[ipc] worktrees:create failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.worktreesRemove,
    async (projectPath: string, worktreePath: string, options?: { force?: boolean; ignoreCleanupFailure?: boolean }) => {
      try {
        return await removeWorktree(projectPath, worktreePath, {
          force: options?.force === true,
          ignoreCleanupFailure: options?.ignoreCleanupFailure === true,
        })
      } catch (err) {
        console.error('[ipc] worktrees:remove failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.worktreesGitDiffStat,
    async (worktreePath: string, baseBranch?: string) => {
      try {
        return await gitDiffStat(worktreePath, baseBranch)
      } catch (err) {
        console.error('[ipc] worktrees:gitDiffStat failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.rolesList, async (projectPath: string | null) => {
    try {
      return await listRoles(projectPath)
    } catch (err) {
      console.error('[ipc] roles:list failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  handle(IPC_CHANNELS.rolesSave,
    async (scope: RoleScope,
      projectPath: string | null,
      role: RoleDraft,
    ) => {
      try {
        return await saveRole(scope, projectPath, role)
      } catch (err) {
        console.error('[ipc] roles:save failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.rolesRemove,
    async (scope: RoleScope, projectPath: string | null, id: string) => {
      try {
        return await deleteRole(scope, projectPath, id)
      } catch (err) {
        console.error('[ipc] roles:remove failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.rolesGenerate,
    async (prompt: string) => {
      try {
        return await generateRoleContent(prompt)
      } catch (err) {
        console.error('[ipc] roles:generate failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.agenciesList,
    async (projectPath: string | null) => {
      try {
        return await listAgencies(projectPath)
      } catch (err) {
        console.error('[ipc] agencies:list failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.agenciesSave,
    async (scope: AgencyScope,
      projectPath: string | null,
      agency: AgencyDraft,
    ) => {
      try {
        return await saveAgency(scope, projectPath, agency)
      } catch (err) {
        console.error('[ipc] agencies:save failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.agenciesRemove,
    async (scope: AgencyScope, projectPath: string | null, id: string) => {
      try {
        return await deleteAgency(scope, projectPath, id)
      } catch (err) {
        console.error('[ipc] agencies:remove failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.agenciesStart,
    async (params: StartAgencyParams) => {
      try {
        return await startAgency(params)
      } catch (err) {
        console.error('[ipc] agencies:start failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.skillsList,
    async (projectPath: string) => {
      try {
        return await listSkills(projectPath)
      } catch (err) {
        console.error('[ipc] skills:list failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.skillsInstall,
    async (projectPath: string,
      source: string,
      scope: 'project' | 'global',
      approvals: SkillApproval[] | undefined,
      packageInstall?: import('@shared/skill-packages').SkillPackageInstall,
    ) => {
      try {
        return await installSkill(projectPath, source, scope, approvals, packageInstall)
      } catch (err) {
        console.error('[ipc] skills:install-reviewed failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.skillsPreviewPackage, previewPackage)
  handle(IPC_CHANNELS.skillsPreview,
    async (projectPath: string, source: string) => {
      try {
        return await previewSkills(projectPath, source)
      } catch (err) {
        console.error('[ipc] skills:preview-isolated failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.skillsRemove,
    async (projectPath: string, skill: Skill) => {
      try {
        return await removeSkill(projectPath, skill)
      } catch (err) {
        console.error('[ipc] skills:remove failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.skillsRemoveMany,
    async (projectPath: string, skills: Skill[]) => {
      try {
        return await removeSkills(projectPath, skills)
      } catch (err) {
        console.error('[ipc] skills:remove-many failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.skillsAdopt,
    async (projectPath: string, skill: Skill) => {
      try {
        return await adoptSkill(projectPath, skill, runtimePaths().userData)
      } catch (err) {
        console.error('[ipc] skills:adopt failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.skillsGenerate,
    async (prompt: string) => {
      try {
        return await generateSkillContent(prompt)
      } catch (err) {
        console.error('[ipc] skills:generate failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.skillsSave,
    async (projectPath: string, id: string, scope: 'project' | 'global', content: string) => {
      try {
        return await saveSkill(projectPath, id, scope, content)
      } catch (err) {
        console.error('[ipc] skills:save failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.commandsList,
    async (projectPath: string) => {
      try {
        return await listCommands(projectPath)
      } catch (err) {
        console.error('[ipc] commands:list failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.commandsListInvocables,
    async (projectPath: string | null, harnessId: string) => {
      try {
        return await listInvocables(projectPath, harnessId)
      } catch (err) {
        console.error('[ipc] commands:listInvocables failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.commandsGenerate,
    async (prompt: string) => {
      try {
        return await generateCommandContent(prompt)
      } catch (err) {
        console.error('[ipc] commands:generate failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.commandsSave,
    async (scope: 'project' | 'global',
      projectPath: string,
      id: string,
      body: string,
      existing?: SlashCommand,
    ) => {
      try {
        const result = await saveCommand(scope, projectPath, id, body, existing)
        broadcastCommandsChanged()
        return result
      } catch (err) {
        console.error('[ipc] commands:save failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.commandsRemove,
    async (projectPath: string, cmd: SlashCommand) => {
      try {
        await removeCommand(projectPath, cmd)
        broadcastCommandsChanged()
      } catch (err) {
        console.error('[ipc] commands:remove failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.commandsAdopt,
    async (projectPath: string, cmd: SlashCommand) => {
      try {
        await adoptCommand(projectPath, cmd, runtimePaths().userData)
        broadcastCommandsChanged()
      } catch (err) {
        console.error('[ipc] commands:adopt failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.remotesDetect, (projectPath: string) =>
    detectRemoteSources(projectPath),
  )
  handle(IPC_CHANNELS.sessionsAssignmentActivity,
    (parentId: string) => listAssignments(parentId).map(({ id, workerSessionId, status, delivery, result, createdAt }) => {
      const target = remoteAssignment(id)
      return {
        id, workerSessionId, status: status === 'not_started' ? 'failed' : status, delivery, result, createdAt,
        ...(target ? { remote: { title: target.dispatch.title, host: target.peer.host,
          profile: target.peer.profile, harnessId: target.dispatch.harnessId, code: returnedCode(id) } } : {}),
      }
    }),
  )
  handle(IPC_CHANNELS.sessionsListPersisted,
    (projectPath: string | null) => {
      const children = remoteChildrenByParent()
      return sessionRegistry.listSessions(projectPath).map(session => {
        const inbound = inboundAssignment(session.localId)
        return {
          ...session,
          remoteChildren: children.get(session.localId),
          remoteParent: inbound ? { assignmentId: inbound.id, parentId: inbound.parentSessionId } : undefined,
        }
      })
    },
  )
  handle(IPC_CHANNELS.sessionsGetByLocalId,
    (localId: string) => sessionRegistry.getSession(localId) ?? null,
  )
  handle(IPC_CHANNELS.sessionsResumeInTerminal, (id: string) => {
    return resumeInTerminal(id)
  })
  handle(IPC_CHANNELS.sessionsTerminalOwners, () => {
    return terminalOwners()
  })
  handle(IPC_CHANNELS.sessionsResumeInChat, (id: string) => {
    return resumeInChat(id)
  })
  handle(IPC_CHANNELS.sessionsResume,
    async (localId: string) => {
      try {
        // localId can be a session UUID (agency instanceId or solo) or an agent UUID.
        const session = sessionRegistry.getSession(localId)
        if (session?.agencyId) {
          // localId is the agency session UUID
          if (!isAgencyRuntimeActive(localId)) {
            await resumeAgency(localId)
          }
          return localId
        }

        // Check if localId is an agentLocalId belonging to an agency
        const agent = sessionRegistry.getAgent(localId)
        if (agent && agent.sessionLocalId !== localId) {
          const parentSession = sessionRegistry.getSession(agent.sessionLocalId)
          if (parentSession?.agencyId) {
            if (!isAgencyRuntimeActive(agent.sessionLocalId)) {
              await resumeAgency(agent.sessionLocalId)
            }
            if (isSessionActive(localId)) return localId
            // Fall through to resumeSession if this agent wasn't re-activated
          }
        }

        return await resumeSession(localId)
      } catch (err) {
        console.error('[ipc] sessions:resume failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.sessionsDeletePersisted,
    async (localId: string) => withChatWriter([localId], async () => {
      const session = sessionRegistry.getSession(localId)
      if (session) {
        await removeSessionFromPlans(session.projectPath, localId).catch(() => {})
      }
      forgetSessionApprovals(localId)
      await sessionRegistry.deleteSession(localId)
    }),
  )
  handle(IPC_CHANNELS.sessionsTouchPersisted,
    (localId: string) => {
      sessionRegistry.touchSession(localId)
    },
  )
  handle(IPC_CHANNELS.sessionsReopen, async (id: string, source?: HistoricalSessionSource) => {
    if (source) {
      await reopenHistoricalSession(id, source)
    } else {
      const agent = sessionRegistry.getAgent(id)
      if (!agent || agent.sessionLocalId !== id || agent.status !== 'completed' || isSessionActive(id)) {
        throw new Error(t('errors.ipc.onlyCompletedSoloConversationsCanBe'))
      }
      sessionRegistry.updateAgent(id, { status: 'idle' })
      sessionRegistry.updateSession(id, { status: 'idle' })
    }
    broadcastStatus({ sessionId: id, agentLocalId: id, status: 'idle' })
    return sessionRegistry.getAgent(id)
  })
  handle(IPC_CHANNELS.sessionsContextImage, (id: string, key: string) => {
    const image = imageBlocks(id, [key])[0]!.source
    return 'data:' + image.media_type + ';base64,' + image.data
  })
  handle(IPC_CHANNELS.sessionsPreviewContext, (id, harness, model) => {
    return previewContext(id, harness, model)
  })
  handle(IPC_CHANNELS.sessionsSaveContext, (id, choice) => {
    return saveContext(id, choice)
  })
  handle(IPC_CHANNELS.sessionsSetModel, (localId, model, harnessId, choice) => {
    return setModel(localId, model, harnessId, choice)
  })
  handle(IPC_CHANNELS.sessionsSetResponseLanguage, (sessionLocalId: unknown, language: unknown) => {
    if (typeof sessionLocalId !== 'string' || !isResponseLanguage(language)) throw new InternalError('invalid response language request')
    setResponseLanguage(sessionLocalId, language)
  })
  handle(IPC_CHANNELS.sessionsSetEffort,
    async (localId: string, effort: RoleEffort) => {
      try {
        return await setEffort(localId, effort)
      } catch (err) {
        console.error('[ipc] sessions:setEffort failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.sessionsSetPermissionMode,
    async (localId: string, mode: PermissionMode) => {
      try {
        return await setPermissionMode(localId, mode)
      } catch (err) {
        console.error('[ipc] sessions:setPermissionMode failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.sessionsListUsageLimitHolds, () => listUsageLimitHolds())
  handle(IPC_CHANNELS.sessionsSetUsageLimitAutoContinue,
    (agentLocalId: string, enabled: boolean) => setUsageLimitAutoContinue(agentLocalId, enabled),
  )
  handle(IPC_CHANNELS.sessionsContinueAfterUsageLimit,
    (agentLocalId: string) => continueAfterUsageLimit(agentLocalId),
  )
  handle(IPC_CHANNELS.sessionsDismissError, (id: string) => dismissSessionError(id))
  handle(IPC_CHANNELS.sessionsDeleteHistorical,
    (projectPath: string | null, sessionId: string) =>
      deleteHistoricalSession(projectPath, sessionId),
  )
  handle(IPC_CHANNELS.sessionsDeleteAllHistorical,
    (projectPath: string | null) => deleteAllHistoricalSessions(projectPath),
  )
  handle(IPC_CHANNELS.sessionsDeleteAllPersisted,
    async (projectPath: string | null) => {
      await removeAllSessionsFromPlans(projectPath).catch(() => {})
      await sessionRegistry.deleteAllForProject(projectPath)
    },
  )
  handle(IPC_CHANNELS.sessionsGetAgents,
    (sessionLocalId: string) => sessionRegistry.listAgentsBySession(sessionLocalId),
  )
  handle(IPC_CHANNELS.sessionsListTrackedSdkIds,
    (projectPath: string | null) => sessionRegistry.listTrackedSdkIds(projectPath),
  )
  handle(IPC_CHANNELS.sessionsAddAgent,
    async (sessionLocalId: string, params: AddAgentParams) => {
      try {
        const session = sessionRegistry.getSession(sessionLocalId)
        if (!session) throw new InternalError(`Session ${sessionLocalId} not found`)
        const agentLocalId = randomUUID()
        return await startSession(
          {
            localId: agentLocalId,
            agentLocalId,
            sessionLocalId,
            projectPath: session.projectPath,
            worktreePath: session.worktreePath ?? undefined,
            ...params,
          },
          // General chats carry no agentkeeper MCP server.
          isGeneralProject(session.projectPath)
            ? {}
            : { mcpFactory: () => createProjectMcp(session.projectPath, agentLocalId) },
        )
      } catch (err) {
        console.error('[ipc] sessions:addAgent failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.sessionsReconnectMcp,
    async (agentLocalId: string) => {
      try {
        const agent = sessionRegistry.getAgent(agentLocalId)
        if (!agent?.sdkSessionId) throw new InternalError(`No SDK session ID for agent ${agentLocalId}`)
        const persistedSession = sessionRegistry.getSession(agent.sessionLocalId)
        if (!persistedSession) throw new InternalError(`No persisted session for agent ${agentLocalId}`)
        const factory = persistedSession.agencyId
          ? () => createOrchestratorMcp(persistedSession.projectPath, agentLocalId)
          : () => createProjectMcp(persistedSession.projectPath, agentLocalId)
        return await reconnectSessionMcp(agentLocalId, factory)
      } catch (err) {
        console.error('[ipc] sessions:reconnectMcp failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.sessionsEditAndRerun,
    async (agentLocalId: string, truncateFromUuid: string, newText: string, originalText?: string | null, attachments?: Attachment[]) => {
      try {
        await editAndRerun(agentLocalId, truncateFromUuid, newText, originalText, attachments)
      } catch (err) {
        console.error('[ipc] sessions:editAndRerun failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.sessionsUndoEditAndRerun,
    async (agentLocalId: string) => {
      try {
        await undoEditAndRerun(agentLocalId)
      } catch (err) {
        console.error('[ipc] sessions:undoEditAndRerun failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.sessionsGeneratePrediction,
    async (request: ComposerPredictionRequest) => {
      try {
        return await generateComposerPrediction(request)
      } catch (err) {
        console.error('[ipc] sessions:generatePrediction failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.sessionsCancelPrediction,
    (agentLocalId: string) => {
      if (typeof agentLocalId === 'string') cancelComposerPrediction(agentLocalId)
    },
  )
  handle(IPC_CHANNELS.agenciesResume,
    async (instanceId: string) => {
      try {
        return await resumeAgency(instanceId)
      } catch (err) {
        console.error('[ipc] agencies:resume failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  handle(IPC_CHANNELS.agenciesSetFallbackModel,
    async (instanceId: string, model: string) => {
      const session = sessionRegistry.getSession(instanceId)
      if (!session) return { ok: false, reason: 'session-not-found', message: `Session ${instanceId} was not found.` }
      if (!session.agencyName) return { ok: false, reason: 'agency-owned', message: 'This is not an agency session.' }
      const status = sessionRegistry.computeSessionStatus(sessionRegistry.listAgentsBySession(instanceId))
      if (status === 'running') return { ok: false, reason: 'session-running', message: 'Wait for the agency turn to finish before changing its fallback model.' }
      if (status === 'completed' || status === 'inactive' || status === 'error') {
        return { ok: false, reason: 'session-terminal', message: `Cannot change the model on a ${status} agency.` }
      }
      const harnessId = session.harnessId
      if ((await getCapabilities(harnessId)).modelSelection === 'draft-only') {
        return { ok: false, reason: 'model-selection-unsupported', message: 'This harness fixes the model when the agency starts.' }
      }
      const validated = await validateCustomModel(harnessId, model)
      if (!validated) return { ok: false, reason: 'model-invalid', message: 'The selected model is not available for this harness.' }
      sessionRegistry.updateSession(instanceId, { model: validated })
      return { ok: true }
    },
  )
  handle(IPC_CHANNELS.reviewNotesList, (session: string) => reviewNotesService.listReviewNotes(session))
  handle(IPC_CHANNELS.reviewNotesAdd, (note: NewReviewNote) => reviewNotesService.addReviewNote(note))
  handle(IPC_CHANNELS.reviewNotesStatus, (session: string, id: string, status: ReviewNote['status']) => reviewNotesService.setReviewNoteStatus(session, id, status))
  handle(IPC_CHANNELS.reviewNotesCompose, (session: string, ids: string[]) => reviewNotesService.composeReviewNotes(session, ids))
  handle(IPC_CHANNELS.diffsRevert, (worktree: string, agent: string, turn: number) => revertTurn(worktree, agent, turn))
  handle(IPC_CHANNELS.diffsGet, (worktree: string, source: DiffSource) => diffService.getDiff(worktree, source))
  handle(IPC_CHANNELS.diffsTurns, (worktree: string) => diffService.listTurns(worktree))
  handle(IPC_CHANNELS.diffsCommits, (worktree: string, limit?: number) => diffService.listCommits(worktree, limit))
  handle(IPC_CHANNELS.gitGetBranch, (projectPath: string) => {
    return getBranch(projectPath)
  })
  handle(IPC_CHANNELS.gitGetStatus, (projectPath: string) => {
    return getStatus(projectPath)
  })
  handle(IPC_CHANNELS.gitStageFiles, (projectPath: string, files: string[]) => {
    return stageFiles(projectPath, files)
  })
  handle(IPC_CHANNELS.gitUnstageFiles, (projectPath: string, files: string[]) => {
    return unstageFiles(projectPath, files)
  })
  handle(IPC_CHANNELS.gitCommit, (projectPath: string, message: string) => {
    return commit(projectPath, message)
  })
  handle(IPC_CHANNELS.gitPush, (projectPath: string) => {
    return push(projectPath)
  })
  handle(IPC_CHANNELS.gitPull, (projectPath: string) => {
    return pull(projectPath)
  })
  handle(IPC_CHANNELS.gitCreateBranch, (projectPath: string, branchName: string) => {
    return createBranch(projectPath, branchName)
  })
  handle(IPC_CHANNELS.gitListBranches, async (projectPath: string) => {
    try {
      return await listBranches(projectPath)
    } catch (err) {
      console.error('[ipc] git:listBranches failed:', err)
      return []
    }
  })
  handle(IPC_CHANNELS.gitIsRepo, (projectPath: string) => {
    return isGitRepo(projectPath)
  })
  // Enforced here (not only in the renderer) — the mobile companion and future
  // callers hit the same channel. Changing HEAD under a running agent corrupts
  // its pinned-branch assumptions, but re-selecting the current branch is a
  // no-op and must allow multiple sessions to share that checkout. Path
  // comparison, not project identity: linked worktrees have independent HEADs.
  function hasLiveSessionAt(projectPath: string): boolean {
    if ([...terminalWorkspaces().values()].includes(projectPath)) return true
    const LIVE = new Set(['running', 'starting', 'blocked'])
    return sessionRegistry
      .listAllSessions()
      .some((s) => (s.worktreePath ?? s.projectPath) === projectPath && LIVE.has(s.status ?? ''))
  }

  handle(IPC_CHANNELS.gitSwitchBranch,
    async (projectPath: string, name: string, opts?: SwitchBranchOptions): Promise<SwitchResult> => {
      const blocked = liveSessionBlocksBranchSwitch(
        hasLiveSessionAt(projectPath),
        await getBranch(projectPath),
        name,
      )
      if (blocked) return { ok: false, blocked: 'live-session' }
      return switchBranch(projectPath, name, opts)
    },
  )
  handle(IPC_CHANNELS.gitSwitchBranchCreate,
    (projectPath: string, name: string, from?: string): Promise<SwitchResult> | SwitchResult => {
      if (hasLiveSessionAt(projectPath)) return { ok: false, blocked: 'live-session' }
      return switchBranchCreate(projectPath, name, from)
    },
  )
  handle(IPC_CHANNELS.gitSuggestCommits, (projectPath: string) => {
    return suggestCommits(projectPath)
  })
  handle(IPC_CHANNELS.gitPullRequestContext, (worktree: string) => {
    return pullRequestContext(worktree, getWorktreeRecord(worktree)?.baseRef)
  })
  handle(IPC_CHANNELS.gitPushForPullRequest, (worktree: string, branch: string, baseBranch: string, provider: string) => {
    return pushForPullRequest(worktree, branch, baseBranch, provider)
  })
  handle(IPC_CHANNELS.gitSuggestPullRequest, (worktree: string, sessionLocalId: string, baseBranch: string) => {
    return suggestPullRequest(worktree, sessionLocalId, baseBranch)
  })
  handle(IPC_CHANNELS.fsListDirectory, async (dirPath: string) => {
    const EXCLUDED = new Set(['.git', 'node_modules', '.DS_Store', 'dist', '.next', 'build'])
    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true })
      const result: FsEntry[] = entries
        .filter((e) => !EXCLUDED.has(e.name))
        .map((e) => ({
          name: e.name,
          path: `${dirPath}/${e.name}`,
          isDirectory: e.isDirectory(),
        }))
        .sort((a, b) => {
          if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
          return a.name.localeCompare(b.name)
        })
      return result
    } catch {
      return []
    }
  })
  handle(IPC_CHANNELS.fsReadFile, async (rootPath: unknown, filePath: unknown) => {
    if (typeof rootPath !== 'string' || typeof filePath !== 'string' || !path.isAbsolute(rootPath) || !(await isSearchableRoot(path.resolve(rootPath)))) {
      throw new Error(t('errors.ipc.fileOutsideProject'))
    }
    return readFileWithin(path.resolve(rootPath), filePath)
  })
  handle(IPC_CHANNELS.fsSearchFiles, async (rootPath: unknown, query: unknown, limit: unknown) => {
    if (typeof rootPath !== 'string' || typeof query !== 'string') return []
    if (!path.isAbsolute(rootPath)) return []
    const root = path.resolve(rootPath)
    if (!(await isSearchableRoot(root))) {
      throw new Error(t('errors.ipc.fileSearchIsLimitedToRegistered'))
    }
    return searchFiles(root, query, limit)
  })
  handle(IPC_CHANNELS.plansList, (projectPath: string) => listPlans(projectPath))
  handle(IPC_CHANNELS.plansGet, (projectPath: string, id: string) => getPlan(projectPath, id))
  handle(IPC_CHANNELS.plansCreate,
    (projectPath: string, data: PlansCreateInput) => createPlan(projectPath, data),
  )
  handle(IPC_CHANNELS.plansUpdate,
    (projectPath: string, id: string, patch: PlansUpdateInput) =>
      updatePlan(projectPath, id, patch),
  )
  handle(IPC_CHANNELS.plansDelete, (projectPath: string, id: string) =>
    deletePlan(projectPath, id),
  )
  handle(IPC_CHANNELS.plansListJobs, (projectPath: string, planId: string) =>
    listPlanJobs(projectPath, planId),
  )
  handle(IPC_CHANNELS.plansLinkSession,
    async (projectPath: string, planId: string, sessionLocalId: string, stepId: string | null) => {
      if (!(await getPlan(projectPath, planId))) throw new Error(t('errors.ipc.planNotFound', { planId }))
      linkSessionToPlan(planId, sessionLocalId, stepId)
      broadcastPlanUpdated(projectPath, planId)
    },
  )
  handle(IPC_CHANNELS.policyGet, (scope: EditableScope, projectPath: string | null) =>
    readPolicyFile(scope, projectPath),
  )
  handle(IPC_CHANNELS.policySave, (scope: EditableScope, projectPath: string | null, rules: PolicyRule[]) =>
    writePolicyFile(scope, projectPath, rules),
  )
  handle(IPC_CHANNELS.policyAddRule, (scope: EditableScope, projectPath: string | null, rule: PolicyRule) =>
    addPolicyRule(scope, projectPath, rule),
  )
  handle(IPC_CHANNELS.policyTest, async (command: string, projectPath: string | null, roleId: string | null) => {
    const project = projectPath && !isGeneralProject(projectPath) ? projectPath : null
    const role = roleId ? (await listRoles(project)).find(r => r.id === roleId) : null
    const policy = await loadCommandPolicy({ projectPath: project, role })
    return toTestResult(evaluateCommand(command, policy), policy)
  })
  handle(IPC_CHANNELS.projectActionsGet, (projectPath: string) =>
    getProjectActionsState(projectPath),
  )
  handle(IPC_CHANNELS.projectActionsSaveFile, (projectPath: string, file: 'project' | 'local', text: string) =>
    saveProjectConfig(projectPath, file === 'local' ? 'local' : 'project', String(text)),
  )
  handle(IPC_CHANNELS.projectActionsTrust, (projectPath: string, hash: string) =>
    trustProject(projectPath, hash),
  )
  handle(IPC_CHANNELS.projectActionsRevokeTrust, (projectPath: string) =>
    revokeProjectTrust(projectPath),
  )
  handle(IPC_CHANNELS.projectActionsRun, async (input: RunProjectActionInput): Promise<RunProjectActionResult> => {
    const worktreePath = await assertProjectWorktree(input.projectPath, input.worktreePath ?? input.projectPath)
    try {
      const { run } = await startAction({ projectPath: input.projectPath, worktreePath, actionId: input.actionId, trigger: 'user' })
      return { status: 'started', run }
    } catch (err) {
      if (err instanceof TrustRequiredError) return { status: 'untrusted', state: await getProjectActionsState(input.projectPath) }
      throw err
    }
  })
  handle(IPC_CHANNELS.projectActionsCancel, (runId: string) => cancelRun(runId))
  handle(IPC_CHANNELS.projectActionsListRuns, (filter: { projectPath?: string; worktreePath?: string; limit?: number }) =>
    listActionRuns(filter ?? {}),
  )
  for (const [channel, handler] of environmentHandlers(environments)) handle(channel, handler)
  handle(IPC_CHANNELS.approvalsList, (filter: { sessionLocalId?: string }) => listPendingApprovals(filter))
  handle(IPC_CHANNELS.approvalsDecide, (input: ApprovalDecisionInput) => decideApproval(input, 'desktop'))
  handle(IPC_CHANNELS.progressForSession, (sessionLocalId: string) =>
    sessionActivity(sessionLocalId),
  )
  handle(IPC_CHANNELS.usageGetSummary, (request: UsageSummaryRequest): UsageSummary =>
    getUsageSummary(request),
  )
  handle(IPC_CHANNELS.usageGetScanStatus, (): UsageScanStatus => getUsageScanStatus())
  handle(IPC_CHANNELS.usageGetLimits, (refresh: UsageLimitsRefresh): Promise<UsageLimitsEntry[]> =>
    getUsageLimits(refresh === 'force' || refresh === 'ifStale' ? refresh : 'cached'),
  )
  handle(IPC_CHANNELS.usageGetModelDetail, (request: UsageModelDetailRequest): UsageModelDetail =>
    getUsageModelDetail(request),
  )
  handle(IPC_CHANNELS.usageStorage, (action: unknown) => manageStorage(getRawSqlite(), action))
  handle(IPC_CHANNELS.usageGetRetention, (): UsageRetentionInfo => getUsageRetention())
  handle(IPC_CHANNELS.usageSetRetention, (days: unknown): UsageRetentionInfo => {
    if (days !== null && !(typeof days === 'number' && Number.isInteger(days) && days > 0)) {
      throw new Error(t('errors.ipc.retentionMustBeAPositiveWhole'))
    }
    return setUsageRetention(days)
  })
  handle(IPC_CHANNELS.usageRescan, async (): Promise<UsageScanStatus> => {
    await scanUsage()
    return getUsageScanStatus()
  })
  handle(IPC_CHANNELS.pricingGetTable, () => getAllPricing())
  handle(IPC_CHANNELS.pricingRefresh, async () => {
    await refreshFromLiteLLM()
    return getAllPricing()
  })
  handle(IPC_CHANNELS.modelsList, (harnessId?: string) => getAvailableModels(harnessId))
  handle(IPC_CHANNELS.modelsRefresh, (harnessId?: string) => refreshAvailableModels(harnessId))
  handle(IPC_CHANNELS.draftsGet, (sessionLocalId: string) =>
    getDraft(sessionLocalId))
  handle(IPC_CHANNELS.draftsSet, (sessionLocalId: string, text: string, attachments: Attachment[]) =>
    setDraft(sessionLocalId, text, attachments))
  handle(IPC_CHANNELS.draftsClear, (sessionLocalId: string) =>
    clearDraft(sessionLocalId))
  handle(IPC_CHANNELS.statsGetAll, () => getAllStats())
  handle(IPC_CHANNELS.statsUpsert, (sessionLocalId: string,
    totalTokens: number,
    totalCostUsd: number,
    turnCount: number,
    inProgressTokens: number,
  ) => upsertStats(sessionLocalId, totalTokens, totalCostUsd, turnCount, inProgressTokens))
  handle(IPC_CHANNELS.statsImportLegacy, (entries: SessionStatRow[]) => {
    if (isStatsImported()) return
    for (const e of entries) {
      upsertStats(e.sessionLocalId, e.totalTokens, e.totalCostUsd, e.turnCount, e.inProgressTokens)
    }
    markStatsImported()
  })
  handle(IPC_CHANNELS.harnessListAdapters, async (): Promise<HarnessInfo[]> => {
    const adapters = harnessRegistry.list()
    return Promise.all(adapters.map(async (a) => {
      const avail = await a.probeAvailability()
      return {
        id: a.id,
        name: a.name,
        available: avail.available,
        unavailableReason: avail.reason,
        defaultModel: await getDefaultModel(a.id),
      capabilities: await getCapabilities(a.id),
      permissionModes: await getPermissionModes(a.id),
      configuration: a.configuration,
      authentication: a.authentication,
      }
    }))
  })
  handle(IPC_CHANNELS.harnessGetActive, async (): Promise<HarnessInfo> => {
    const active = getHarness()
    const avail = await active.probeAvailability()
    return {
      id: active.id,
      name: active.name,
      available: avail.available,
      unavailableReason: avail.reason,
      defaultModel: await getDefaultModel(active.id),
      capabilities: await getCapabilities(active.id),
      permissionModes: await getPermissionModes(active.id),
      configuration: active.configuration,
      authentication: active.authentication,
    }
  })
  handle(IPC_CHANNELS.harnessSetActive, async (id: string): Promise<void> => {
    harnessRegistry.setDefault(id)
    settingsStore.set({ harnessId: id })
  })
  handle(IPC_CHANNELS.harnessAuth, async (): Promise<HarnessAuthInfo[]> => {
    const adapters = harnessRegistry.list()
    return Promise.all(adapters.map(async (a) => {
      if (a.probeAuthDetail) {
        return { id: a.id, ...(await a.probeAuthDetail()) }
      }
      const auth = await a.resolveAuth()
      if (auth.type === 'api-key' && auth.key) {
        return { id: a.id, type: 'api-key', status: 'authenticated', detail: t('harness.auth.apiKeyConfigured') }
      }
      return { id: a.id, type: 'cli', status: 'unknown', detail: t('harness.auth.reliesOnBinaryLogin') }
    }))
  })
  handle(IPC_CHANNELS.harnessConfigGet, async (id: string): Promise<HarnessConfigurationState> => {
    const adapter = getHarness(id)
    const values = settingsStore.get().harnessConfig?.[id] ?? {}
    const secretFields: string[] = []
    for (const field of adapter.configuration?.fields ?? []) {
      if (field.type === 'secret' && await harnessSecrets.has(id, field.id)) secretFields.push(field.id)
    }
    return { values, secretFields }
  })
  handle(IPC_CHANNELS.harnessConfigSet, (id: string, values: Record<string, string | boolean>) => {
    const adapter = getHarness(id)
    const allowed = new Set((adapter.configuration?.fields ?? []).filter((f) => f.type !== 'secret').map((f) => f.id))
    const sanitized = Object.fromEntries(Object.entries(values).filter(([key, value]) => allowed.has(key) && (typeof value === 'string' || typeof value === 'boolean')))
    const current = settingsStore.get().harnessConfig ?? {}
    settingsStore.set({ harnessConfig: { ...current, [id]: sanitized } })
    invalidateAvailableModels(id)
  })
  handle(IPC_CHANNELS.harnessConfigSecretSet, async (id: string, fieldId: string, value: string) => {
    const field = getHarness(id).configuration?.fields.find((candidate) => candidate.id === fieldId)
    if (field?.type !== 'secret') throw new InternalError(`Unknown secret field '${fieldId}' for harness '${id}'`)
    await harnessSecrets.set(id, fieldId, value)
    invalidateAvailableModels(id)
  })
  handle(IPC_CHANNELS.harnessConfigSecretDelete, async (id: string, fieldId: string) => {
    const field = getHarness(id).configuration?.fields.find((candidate) => candidate.id === fieldId)
    if (field?.type !== 'secret') throw new InternalError(`Unknown secret field '${fieldId}' for harness '${id}'`)
    await harnessSecrets.delete(id, fieldId)
    invalidateAvailableModels(id)
  })
  handle(IPC_CHANNELS.harnessAuthAction, async (id: string) => {
    const adapter = getHarness(id)
    const command = adapter.authentication?.login
    if (!command) throw new Error(t('errors.ipc.doesNotProvideAnAuthenticationAction', { name: adapter.name }))
    return adapter.runCLI(command.args)
  })
  handle(IPC_CHANNELS.terminalCreate, (cwd: string) => createTerminal(cwd))
  handle(IPC_CHANNELS.terminalAttach, (id: string) => attachTerminal(id))
  handle(IPC_CHANNELS.terminalSendInput, (id: string, data: string) => writeTerminal(id, data))
  handle(IPC_CHANNELS.terminalResize, (id: string, cols: number, rows: number) => resizeTerminal(id, cols, rows))
  handle(IPC_CHANNELS.terminalDestroy, () => {})
  handle(IPC_CHANNELS.terminalKill, (id: string) => killTerminal(id))

  if (!runtimeInfo().packaged) {
    handle(IPC_CHANNELS.devRunMigrations, () => {
      const result = runMigrations(runtimeInfo().version)
      console.log(`[dev] migrations: ${result.applied.length} applied`)
      return { applied: result.applied.length }
    })
  }

  return handlers
}

/** Startup work that used to run while the IPC handlers were registered. */
export function startRuntimeServices(): void {
  // Every session — including ones revived via resume/auto-resume paths that
  // don't pass an mcpFactory — can get the agentkeeper MCP server. General
  // chats use session tools only with the preview or an existing worker.
  setTeamResolver({ roleRuntime, ensureRoleRuntime })
  setDefaultMcpFactoryResolver(({ projectPath, agentLocalId, isAgency }) => {
    if (isGeneralProject(projectPath) && !settingsStore.get().sessionOrchestrationEnabled
      && !sessionRegistry.getSession(agentLocalId)?.parentSessionId) return undefined
    return isAgency && !isGeneralProject(projectPath)
      ? () => createOrchestratorMcp(projectPath, agentLocalId)
      : () => createProjectMcp(projectPath, agentLocalId)
  })
  // Reset any sessions left mid-flight by a previous process, then prune old ones.
  sessionRegistry.resetStaleRunning()
  flushInProgressTokens()
  sessionRegistry.pruneExpiredIfEnabled()
  startHarnessPluginWatcher()
  refreshProjectRemotesSoon()
}

function broadcastCommandsChanged(): void {
  emit('commands.changed', {})
}

/**
 * Watch the active harness's installed_plugins.json and settings.json for
 * changes and broadcast commands:changed so the renderer reloads the list
 * without requiring an app restart.
 */
function startHarnessPluginWatcher(): void {
  const projectPaths = recentProjectsStore.list().map(project => project.path)
  const targets = new Set<string>([
    path.join(getHarness().getPluginsDir(), 'installed_plugins.json'),
    getHarness().getSettingsPath(),
    path.join(os.homedir(), '.agents', 'commands'),
    ...projectPaths.map(project => path.join(project, '.agents', 'commands')),
  ])
  for (const harness of harnessRegistry.list()) {
    if (!harness.capabilities.commands) continue
    for (const location of harness.getCommandLocations('global')) targets.add(location.path)
    for (const project of projectPaths) for (const location of harness.getCommandLocations('project', project)) targets.add(location.path)
  }

  let debounceTimer: ReturnType<typeof setTimeout> | null = null

  function schedulebroadcast(): void {
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(broadcastCommandsChanged, 200)
  }

  for (const desired of targets) {
    let target = desired
    while (!existsSync(target) && path.dirname(target) !== target) target = path.dirname(target)
    try {
      fsWatch(target, { recursive: existsSync(desired) && desired === target }, schedulebroadcast)
    } catch {
      // File may not exist yet (e.g. no plugins installed); ignore.
    }
  }
}

