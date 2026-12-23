import { listAssignments } from './session-assignments'
import { startManualWorkflow, inspectWorkflows, workflowEngine } from './workflows/runtime'
import { revertTurn } from './turn-snapshots'
import * as reviewNotesService from './review-notes'
import type { ReviewNote, NewReviewNote } from '../shared/diffs'
import * as diffService from './diff-service'
import type { DiffSource } from '../shared/diffs'
import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron'
import type { EventMap, PluginManifest } from '@agentkeeper/sdk'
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
  type StartSessionParams,
  type WorkItemCreateParams,
  type WorkItemStatus,
} from '../shared/ipc-contract'
import * as costLedger from './cost-ledger'
import { getDraft, setDraft, clearDraft } from './drafts'
import { getAllStats, upsertStats, markStatsImported, isStatsImported, flushInProgressTokens } from './stats'
import { getDb, runMigrations } from './db/index'
import { sql } from 'drizzle-orm'
import type { SessionStatRow, UsageModelDetail, UsageModelDetailRequest, UsageLimitsEntry, UsageLimitsRefresh, UsageRetentionInfo, UsageScanStatus, UsageSummary, UsageSummaryRequest } from '../shared/ipc-contract'
import { setAppZoom } from './ui-scale'
import { applyWindowAppearance } from './window-appearance'
import { getAllPricing, refreshFromLiteLLM } from './pricing'
import { getUsageRetention, getUsageScanStatus, scanUsage, setUsageRetention } from './usage/scanner'
import { getUsageModelDetail, getUsageSummary } from './usage/summary'
import { getUsageLimits } from './usage/limits'
import { getAvailableModels, refreshAvailableModels, getDefaultModel, invalidateAvailableModels, validateCustomModel } from './models'
import { getCapabilities } from './capabilities'
import { getPermissionModes } from './permission-modes'
import type { WorkItemRegistryFull } from './plugins'
import { getPluginConfig, getPluginEventBus, setPluginConfig } from './plugins'
import {
  cancelAkpInstall,
  checkForUpdates,
  confirmAkpInstall,
  disablePlugin,
  enablePlugin,
  approvePluginPermissions,
  listPlugins,
  isPendingDevInstall,
  prepareAkpInstall,
  prepareDevPluginInstall,
  stopAllDevPlugins,
  uninstallPlugin,
  unloadDevPlugin,
  updatePlugin,
  getPluginRendererBundle,
} from './plugin-manager.js'
import { getActiveHost, setWebContentsOnActiveHosts } from './plugin-loader.js'
import { installedPluginRoot, localizeManifestFromDirectory } from './plugin-l10n.js'
import { imageBlocks } from './context-store'
import { getRawSqlite } from './db/index'
import { detectProjectRemotes, recentProjectsStore } from './store'
import { commit, createBranch, detectRemoteSources, getBranch, getStatus, isGitRepo, listBranches, pull, push, stageFiles, switchBranch, switchBranchCreate, unstageFiles } from './git'
import { liveSessionBlocksBranchSwitch } from './session-branch-policy'
import { suggestCommits } from './git-ai'
import { findMessageMatch } from '../shared/session-search'
import { listSessions, readSession, readSubagent, deleteHistoricalSession, deleteAllHistoricalSessions } from './sessions'
import { broadcastStatus, setTeamResolver, previewContext, saveContext, interruptSession, terminateSession, resumeSession, sendInput, steerInput, steerQueued, startSession, setModel, setEffort, setResponseLanguage, setPermissionMode, isSessionActive, reconnectSessionMcp, setDefaultMcpFactoryResolver, editAndRerun, undoEditAndRerun, listQueued, removeQueued, updateQueued, sendQueuedNow, listUsageLimitHolds, setUsageLimitAutoContinue, continueAfterUsageLimit, forgetSessionApprovals } from './agent'
import { harnessSecrets } from './secrets'
import { registerVoice } from './voice'
import { registerBrowserIpc } from './browser'
import { settingsStore } from './settings'
import { getI18nState, setLocale, setRegionalFormat, t } from './i18n'
import { createWorktree, gitDiffStat, listWorktrees, removeWorktree } from './worktrees'
import { dismissCleanupOffer, executeCleanup, listCleanupOffers, listCleanupRuns, listManagedWorktrees, previewCleanup } from './task-cleanup'
import type { CleanupOptions, CleanupScope } from '../shared/ipc-contract'
import { readFileWithin } from './file-reader'
import { isKnownSearchRoot, searchFiles } from './fs-search'
import { deleteRole, generateRoleContent, listRoles, saveRole } from './roles'
import { addPolicyRule, evaluateCommand, loadCommandPolicy, readPolicyFile, toTestResult, writePolicyFile, type EditableScope } from './command-policy'
import { deleteAgency, listAgencies, saveAgency } from './agencies'
import { roleRuntime, ensureRoleRuntime, generateAndPersistSessionTitle, isAgencyRuntimeActive, resumeAgency, startAgency, createProjectMcp, createOrchestratorMcp } from './orchestrator'
import * as sessionRegistry from './session-registry'
import { executeReset } from './reset'
import { adoptSkill, generateSkillContent, installSkill, listSkills, previewSkills, removeSkill, removeSkills, saveSkill } from './skills'
import { adoptCommand, listCommands, removeCommand, saveCommand, generateCommandContent } from './commands'
import { listInvocables } from './invocables'
import { listPlans, getPlan, createPlan, updatePlan, deletePlan, removeSessionFromPlans, removeAllSessionsFromPlans, linkSessionToPlan, broadcastPlanUpdated } from './plans'
import { listPlanJobs, sessionActivity } from './plan-orchestration'
import { harnessRegistry, getHarness } from './harness/index'
import { configureEndpoint, getRemoteAccessState, issueRemoteToken, regenerateCertificate, resetRemoteAccess, revokeRemoteToken } from './remote'
import { listAudit, listTokens } from './remote/tokens'
import { startWatching, stopWatching } from './watcher.js'
import { registerTerminalHandlers } from './terminal'
import { checkForAppUpdate, downloadAppUpdate, getAppUpdateState, installAppUpdate } from './app-updater'
import { checkHarnessUpdates, getHarnessUpdatesState, onHarnessUpdateSettingsChanged, updateHarness } from './harness-updates'
import { cancelComposerPrediction, generateComposerPrediction } from './composer-predictions'
import type {
  IssueRemoteTokenInput,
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
  SlashCommand,
  StartAgencyParams,
  SwitchBranchOptions,
  SwitchResult,
  RunProjectActionInput,
  RunProjectActionResult,
} from '../shared/ipc-contract'
import { InternalError } from './translate'
import {
  cancelRun,
  getProjectActionsState,
  listRuns as listActionRuns,
  revokeProjectTrust,
  saveProjectConfig,
  startAction,
  trustProject,
} from './project-actions'
import { TrustRequiredError } from './project-trust'
import { approvalBroker } from './approvals'
import { isResponseLanguage } from '../shared/session-language'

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

async function pickProject(): Promise<RecentProject | null> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const result = win
    ? await dialog.showOpenDialog(win, {
        properties: ['openDirectory'],
        title: t('native.dialog.openProject.title'),
      })
    : await dialog.showOpenDialog({
        properties: ['openDirectory'],
        title: t('native.dialog.openProject.title'),
      })
  if (result.canceled || result.filePaths.length === 0) return null
  const projectPath = result.filePaths[0]!
  const project: RecentProject = {
    path: projectPath,
    name: path.basename(projectPath),
    remotes: await detectProjectRemotes(projectPath),
    lastOpenedAt: Date.now(),
  }
  recentProjectsStore.add(project)
  return project
}

export function registerIpcHandlers(registry: WorkItemRegistryFull, mainWebContents: Electron.WebContents) {
  const assertTrustedMainRenderer = (event: Electron.IpcMainInvokeEvent): void => {
    if (event.sender !== mainWebContents || event.senderFrame !== mainWebContents.mainFrame) {
      throw new InternalError('Unauthorized plugin IPC sender')
    }
  }
  registerVoice(assertTrustedMainRenderer, mainWebContents)
  registerBrowserIpc(assertTrustedMainRenderer)
  ipcMain.handle(IPC_CHANNELS.workflowsInspect, (event, projectPath: string) => { assertTrustedMainRenderer(event); return inspectWorkflows(projectPath) })
  ipcMain.handle(IPC_CHANNELS.workflowsDecide, (event, runId: string, stepId: string, attempt: number, approved: boolean) => { assertTrustedMainRenderer(event); if (typeof approved !== 'boolean' || !Number.isInteger(attempt)) return false; return workflowEngine.decideGate(runId, stepId, attempt, approved) })
  ipcMain.handle(IPC_CHANNELS.workflowsCancel, (event, runId: string) => { assertTrustedMainRenderer(event); return workflowEngine.cancel(runId) })
  ipcMain.handle(IPC_CHANNELS.workflowsStart, (event, projectPath: string, id: string, inputs: Record<string, unknown>, parentSessionId?: string) => {
    assertTrustedMainRenderer(event)
    return startManualWorkflow(projectPath, id, inputs, parentSessionId)
  })
  ipcMain.handle(IPC_CHANNELS.appUpdatesGetState, () => getAppUpdateState())
  ipcMain.handle(IPC_CHANNELS.appUpdatesCheck, () => checkForAppUpdate())
  ipcMain.handle(IPC_CHANNELS.appUpdatesDownload, () => downloadAppUpdate())
  ipcMain.handle(IPC_CHANNELS.appUpdatesInstall, () => installAppUpdate())
  ipcMain.handle(IPC_CHANNELS.harnessUpdatesGetState, () => getHarnessUpdatesState())
  ipcMain.handle(IPC_CHANNELS.harnessUpdatesCheck, () => checkHarnessUpdates())
  ipcMain.handle(IPC_CHANNELS.harnessUpdatesRun, (event, harnessId: string) => { assertTrustedMainRenderer(event); return updateHarness(String(harnessId)) })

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

  // Projects (registry)
  ipcMain.handle(IPC_CHANNELS.projectsAdd, async (_event, projectPath: string) => {
    try {
      const remotes = await detectProjectRemotes(projectPath)
      const existing = recentProjectsStore.list().find((p) => p.path === projectPath)
      const project: RecentProject = {
        path: projectPath,
        name: path.basename(projectPath),
        remotes: existing?.remotes.length ? existing.remotes : remotes,
        lastOpenedAt: Date.now(),
      }
      recentProjectsStore.add(project)
      return project
    } catch (err) {
      console.error('[ipc] projects:add failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.projectsRemove, (_event, projectPath: string) => {
    recentProjectsStore.remove(projectPath)
  })
  ipcMain.handle(IPC_CHANNELS.projectsList, () => recentProjectsStore.list())
  ipcMain.handle(IPC_CHANNELS.projectsReorder, (_event, paths: string[]) => {
    recentProjectsStore.reorder(paths)
  })
  ipcMain.handle(IPC_CHANNELS.projectsGetFocused, () => {
    const focusedPath = recentProjectsStore.getFocused()
    if (!focusedPath) return null
    return recentProjectsStore.list().find((p) => p.path === focusedPath) ?? null
  })
  ipcMain.handle(IPC_CHANNELS.projectsSetFocused, (_event, projectPath: string | null) => {
    recentProjectsStore.setFocused(projectPath)
  })
  ipcMain.handle(IPC_CHANNELS.projectsGetPinnedBranches, (_event, projectPath: string) => {
    return recentProjectsStore.getPinnedBranches(projectPath)
  })
  ipcMain.handle(IPC_CHANNELS.projectsSetPinnedBranches, (_event, projectPath: string, branches: string[]) => {
    recentProjectsStore.setPinnedBranches(projectPath, branches)
  })
  ipcMain.handle(IPC_CHANNELS.projectsRename, (_event, oldPath: string, newName: string, renameDir: boolean) => {
    try {
      return recentProjectsStore.rename(oldPath, newName, renameDir)
    } catch (err) {
      console.error('[ipc] projects:rename failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.projectsUpdate, async (_event, oldPath: string, name: string, sourcePath: string) => {
    try {
      const trimmedName = name.trim()
      if (!trimmedName) throw new Error(t('errors.ipc.projectNameIsRequired'))
      const stats = await fs.stat(sourcePath)
      if (!stats.isDirectory()) throw new Error(t('errors.ipc.sourceFolderMustBeADirectory'))
      const remotes = await detectProjectRemotes(sourcePath)
      return recentProjectsStore.update(oldPath, {
        path: sourcePath,
        name: trimmedName,
        remotes,
        lastOpenedAt: Date.now(),
      })
    } catch (err) {
      console.error('[ipc] projects:update failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.projectsReveal, (_event, projectPath: string) => {
    shell.showItemInFolder(projectPath)
  })
  ipcMain.handle(IPC_CHANNELS.projectsPickFolder, async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]!
  })

  ipcMain.handle(IPC_CHANNELS.projectsCreate, async (_event, params: CreateProjectParams) => {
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
      remotes,
      lastOpenedAt: Date.now(),
    }
    recentProjectsStore.add(project)
    return project
  })

  ipcMain.handle(IPC_CHANNELS.dialogOpenFiles, async (): Promise<Attachment[]> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] })
      : await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] })
    if (result.canceled || result.filePaths.length === 0) return []
    return Promise.all(
      result.filePaths.map(async (filePath) => {
        const name = path.basename(filePath)
        const buf = await fs.readFile(filePath)
        // Detect MIME from extension — good enough for images and common text files
        const ext = path.extname(filePath).toLowerCase()
        const imageExts: Record<string, string> = {
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.gif': 'image/gif',
          '.webp': 'image/webp',
        }
        const mimeType = imageExts[ext] ?? 'text/plain'
        const content = mimeType.startsWith('image/')
          ? buf.toString('base64')
          : buf.toString('utf-8')
        return { name, mimeType, content } satisfies Attachment
      }),
    )
  })

  // Projects (legacy — kept for existing UI)
  ipcMain.handle(IPC_CHANNELS.projectPick, () => pickProject())
  ipcMain.handle(IPC_CHANNELS.projectRecentList, () =>
    recentProjectsStore.list(),
  )
  ipcMain.handle(IPC_CHANNELS.projectRecentRemove, (_event, p: string) => {
    recentProjectsStore.remove(p)
  })

  ipcMain.handle(IPC_CHANNELS.sessionsSearchMessages, async (_event, projectPath: string | null, sessionId: string, query: string, harnessId?: string) => {
    const needle = query.trim().toLowerCase()
    if (!needle || needle.length > 1000) return null
    const session = sessionRegistry.getSession(sessionId)
    const targets = session
      ? sessionRegistry.listAgentsBySession(sessionId).flatMap(agent => [
          ...(agent.transcriptHistory ?? []),
          ...(agent.sdkSessionId ? [{ sdkSessionId: agent.sdkSessionId, harnessId: agent.harnessId ?? session.harnessId }] : []),
        ])
      : [{ sdkSessionId: sessionId, harnessId }]
    for (const target of targets) {
      const transcript = await readSession(session?.worktreePath ?? session?.projectPath ?? projectPath, target.sdkSessionId, target.harnessId)
      const match = transcript ? findMessageMatch(transcript.events, needle) : null
      if (match) return match
    }
    return null
  })

  // Sessions — historical
  ipcMain.handle(IPC_CHANNELS.sessionsList, (_event, projectPath: string | null) =>
    listSessions(projectPath),
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsRead,
    (_event, projectPath: string | null, sessionId: string, harnessId?: string) => readSession(projectPath, sessionId, harnessId),
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsReadSubagent,
    (_event, projectPath: string | null, sessionId: string, toolUseId: string, harnessId: string) => readSubagent(projectPath, sessionId, toolUseId, harnessId),
  )

  ipcMain.handle(
    IPC_CHANNELS.pluginsGetRendererBundle,
    (event, pluginId: string, viewId: string) => { assertTrustedMainRenderer(event); return getPluginRendererBundle(pluginId, viewId) },
  )

  // Sessions — live. Every handler normalizes its error to a plain message
  // because Electron's IPC structured-clone refuses some Error shapes
  // (causes, AggregateError, class-prototype'd exceptions from the SDK).
  ipcMain.handle(
    IPC_CHANNELS.sessionStart,
    async (_event, params: StartSessionParams) => {
      try {
        // Resolve any user-selected external MCP servers into plain configs
        // the SDK can consume directly (stdio/http/sse — no SDK objects needed).
        const additionalMcpServers: Record<string, import('./agent').ExternalMcpConfig> = {}
        if (params.mcpServerIds && params.mcpServerIds.length > 0) {
          const allEntries = settingsStore.get().mcpServers ?? []
          for (const id of params.mcpServerIds) {
            const entry = allEntries.find((e) => e.id === id)
            if (!entry) continue
            if (entry.type === 'stdio' && entry.command) {
              additionalMcpServers[entry.name] = {
                type: 'stdio' as const,
                command: entry.command,
                ...(entry.args ? { args: entry.args } : {}),
                ...(entry.env ? { env: entry.env } : {}),
              }
            } else if ((entry.type === 'http' || entry.type === 'sse') && entry.url) {
              additionalMcpServers[entry.name] = {
                type: entry.type,
                url: entry.url,
                ...(entry.headers ? { headers: entry.headers } : {}),
              }
            }
          }
        }

        // The default MCP resolver binds the agentkeeper server to the agent id
        // startSession assigns, which progress and review tools need.
        const agentLocalId = await startSession(params, {
          ...(Object.keys(additionalMcpServers).length > 0 ? { additionalMcpServers } : {}),
        })
        if (params.initialPrompt) {
          // Title is stored on the session row; for solo sessions agentLocalId = sessionLocalId.
          const sessionId = params.sessionLocalId ?? agentLocalId
          void generateAndPersistSessionTitle(sessionId, params.initialPrompt)
        }
        return agentLocalId
      } catch (err) {
        console.error('[ipc] session:start failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  // sessionId may be a session UUID (new renderer: agency instanceId or solo
  // UUID) or an agent UUID (old renderer / direct agent targeting). Resolves
  // the agent that takes composer input and wakes its agency runtime.
  async function resolveInputTarget(sessionId: string): Promise<{ agentLocalId: string; touchId: string }> {
    let agentLocalIdToSend = sessionId
    let agencySessionId: string | null = null

    const session = sessionRegistry.getSession(sessionId)
    if (session?.agencyId) {
      const solo = sessionRegistry.soloRole(sessionId)
      if (solo) return { agentLocalId: solo.localId, touchId: sessionId }
      // sessionId is the agency session UUID — find the entry-point agent
      agencySessionId = sessionId
      const agents = sessionRegistry.listAgentsBySession(sessionId)
      const entryAgent = agents.find(a => a.isEntryPoint) ?? agents[0]
      if (entryAgent) agentLocalIdToSend = entryAgent.localId
    } else {
      // sessionId may be an agentLocalId belonging to an agency
      const agent = sessionRegistry.getAgent(sessionId)
      if (agent && agent.sessionLocalId !== sessionId) {
        const parentSession = sessionRegistry.getSession(agent.sessionLocalId)
        if (parentSession?.agencyId) agencySessionId = agent.sessionLocalId
      }
    }

    if (agencySessionId && !isAgencyRuntimeActive(agencySessionId)) {
      await resumeAgency(agencySessionId)
    }
    return { agentLocalId: agentLocalIdToSend, touchId: agencySessionId ?? sessionId }
  }

  ipcMain.handle(
    IPC_CHANNELS.sessionInput,
    async (_event, sessionId: string, text: string, attachments?: Attachment[]) => {
      try {
        const target = await resolveInputTarget(sessionId)
        await sendInput(target.agentLocalId, text, attachments)
        sessionRegistry.touchSessionUserMessage(target.touchId)
      } catch (err) {
        console.error('[ipc] session:input failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionSteerInput,
    async (_event, sessionId: string, text: string, attachments?: Attachment[]) => {
      try {
        const target = await resolveInputTarget(sessionId)
        await steerInput(target.agentLocalId, text, attachments)
        sessionRegistry.touchSessionUserMessage(target.touchId)
      } catch (err) {
        console.error('[ipc] session:steer-input failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(IPC_CHANNELS.sessionListQueued, (_event, sessionId: string) => listQueued(sessionId))
  ipcMain.handle(IPC_CHANNELS.sessionRemoveQueued, (_event, id: string) => removeQueued(id))
  ipcMain.handle(IPC_CHANNELS.sessionSteerQueued, async (_event, id: string) => {
    const sessionLocalId = await steerQueued(id)
    sessionRegistry.touchSessionUserMessage(sessionLocalId)
  })
  ipcMain.handle(IPC_CHANNELS.sessionUpdateQueued, (_event, id: string, text: string) => updateQueued(id, text))
  ipcMain.handle(IPC_CHANNELS.sessionSendQueuedNow, async (_event, sessionId: string) => {
    const target = await resolveInputTarget(sessionId)
    await sendQueuedNow(sessionId)
    sessionRegistry.touchSessionUserMessage(target.touchId)
  })
  ipcMain.handle(
    IPC_CHANNELS.sessionInterrupt,
    async (_event, sessionId: string) => {
      try {
        return await interruptSession(sessionId)
      } catch (err) {
        console.error('[ipc] session:interrupt failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionTerminate,
    async (_event, sessionId: string) => {
      try {
        await terminateSession(sessionId)
      } catch (err) {
        console.error('[ipc] session:terminate failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )

  // Settings
  ipcMain.handle(IPC_CHANNELS.i18nGetState, () => getI18nState())
  ipcMain.handle(IPC_CHANNELS.i18nSetLocale, (event, locale: unknown) => {
    assertTrustedMainRenderer(event)
    return setLocale(locale)
  })
  ipcMain.handle(IPC_CHANNELS.i18nSetRegionalFormat, (event, tag: unknown) => {
    assertTrustedMainRenderer(event)
    return setRegionalFormat(tag)
  })
  ipcMain.handle(IPC_CHANNELS.i18nRelaunch, (event) => {
    assertTrustedMainRenderer(event)
    app.relaunch()
    app.quit()
  })

  ipcMain.handle(IPC_CHANNELS.settingsGet, () => settingsStore.get())
  ipcMain.handle(
    IPC_CHANNELS.settingsSet,
    (event, partial: Partial<AppSettings>) => {
      assertTrustedMainRenderer(event)
      // Developer mode, language, and remote access each have their own authority path.
      const { pluginDeveloperMode: _ignored, locale: _locale, localeChosen: _chosen, regionalFormat: _format, mobileServer: _mobile, mcpEndpoint: _mcp, ...safePartial } = partial
      const updated = settingsStore.set(safePartial)
      if (safePartial.uiFontSize !== undefined) setAppZoom(event.sender, updated.uiFontSize)
      if (safePartial.theme !== undefined || safePartial.themes !== undefined || safePartial.translucentSidebar !== undefined) applyWindowAppearance(updated)
      if (safePartial.harnessBins || safePartial.customModels) {
        for (const id of new Set([
          ...Object.keys(safePartial.harnessBins ?? {}),
          ...Object.keys(safePartial.customModels ?? {}),
        ])) {
          invalidateAvailableModels(id)
          void refreshAvailableModels(id)
        }
      }
      if (safePartial.harnessBins || safePartial.harnessUpdateChecks !== undefined) onHarnessUpdateSettingsChanged()
      return updated
    },
  )

  // Worktrees
  ipcMain.handle(IPC_CHANNELS.taskCleanupPreview, (_event, scope: CleanupScope) => previewCleanup(scope))
  ipcMain.handle(IPC_CHANNELS.taskCleanupExecute, (_event, scope: CleanupScope, options?: CleanupOptions) => executeCleanup(scope, options))
  ipcMain.handle(IPC_CHANNELS.taskCleanupRuns, () => listCleanupRuns())
  ipcMain.handle(IPC_CHANNELS.taskCleanupWorktrees, (_event, projectPath: string) => listManagedWorktrees(projectPath))
  ipcMain.handle(IPC_CHANNELS.taskCleanupOffers, () => listCleanupOffers())
  ipcMain.handle(IPC_CHANNELS.taskCleanupDismissOffer, (_event, id: string) => dismissCleanupOffer(id))
  ipcMain.handle(
    IPC_CHANNELS.worktreesList,
    async (_event, projectPath: string) => {
      try {
        return await listWorktrees(projectPath)
      } catch (err) {
        console.error('[ipc] worktrees:list failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.worktreesCreate,
    async (_event, projectPath: string, options: { baseRef?: string; branchRequest: string }) => {
      try {
        return await createWorktree(projectPath, options)
      } catch (err) {
        console.error('[ipc] worktrees:create failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.worktreesRemove,
    async (_event, projectPath: string, worktreePath: string, options?: { force?: boolean; ignoreCleanupFailure?: boolean }) => {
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
  ipcMain.handle(
    IPC_CHANNELS.worktreesGitDiffStat,
    async (_event, worktreePath: string, baseBranch?: string) => {
      try {
        return await gitDiffStat(worktreePath, baseBranch)
      } catch (err) {
        console.error('[ipc] worktrees:gitDiffStat failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )

  // Roles
  ipcMain.handle(IPC_CHANNELS.rolesList, async (_event, projectPath: string | null) => {
    try {
      return await listRoles(projectPath)
    } catch (err) {
      console.error('[ipc] roles:list failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(
    IPC_CHANNELS.rolesSave,
    async (
      _event,
      scope: RoleScope,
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
  ipcMain.handle(
    IPC_CHANNELS.rolesRemove,
    async (_event, scope: RoleScope, projectPath: string | null, id: string) => {
      try {
        return await deleteRole(scope, projectPath, id)
      } catch (err) {
        console.error('[ipc] roles:remove failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.rolesGenerate,
    async (_event, prompt: string) => {
      try {
        return await generateRoleContent(prompt)
      } catch (err) {
        console.error('[ipc] roles:generate failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )

  // Agencies
  ipcMain.handle(
    IPC_CHANNELS.agenciesList,
    async (_event, projectPath: string | null) => {
      try {
        return await listAgencies(projectPath)
      } catch (err) {
        console.error('[ipc] agencies:list failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.agenciesSave,
    async (
      _event,
      scope: AgencyScope,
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
  ipcMain.handle(
    IPC_CHANNELS.agenciesRemove,
    async (_event, scope: AgencyScope, projectPath: string | null, id: string) => {
      try {
        return await deleteAgency(scope, projectPath, id)
      } catch (err) {
        console.error('[ipc] agencies:remove failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.agenciesStart,
    async (_event, params: StartAgencyParams) => {
      try {
        return await startAgency(params)
      } catch (err) {
        console.error('[ipc] agencies:start failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )

  // Skills
  ipcMain.handle(
    IPC_CHANNELS.skillsList,
    async (_event, projectPath: string) => {
      try {
        return await listSkills(projectPath)
      } catch (err) {
        console.error('[ipc] skills:list failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.skillsInstall,
    async (
      _event,
      projectPath: string,
      source: string,
      scope: 'project' | 'global',
      skillIds?: string[],
    ) => {
      try {
        return await installSkill(projectPath, source, scope, skillIds)
      } catch (err) {
        console.error('[ipc] skills:install failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.skillsPreview,
    async (_event, projectPath: string, source: string) => {
      try {
        return await previewSkills(projectPath, source)
      } catch (err) {
        console.error('[ipc] skills:preview failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.skillsRemove,
    async (_event, projectPath: string, skill: Skill) => {
      try {
        return await removeSkill(projectPath, skill)
      } catch (err) {
        console.error('[ipc] skills:remove failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.skillsRemoveMany,
    async (_event, projectPath: string, skills: Skill[]) => {
      try {
        return await removeSkills(projectPath, skills)
      } catch (err) {
        console.error('[ipc] skills:remove-many failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.skillsAdopt,
    async (_event, projectPath: string, skill: Skill) => {
      try {
        return await adoptSkill(projectPath, skill, app.getPath('userData'))
      } catch (err) {
        console.error('[ipc] skills:adopt failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.skillsGenerate,
    async (_event, prompt: string) => {
      try {
        return await generateSkillContent(prompt)
      } catch (err) {
        console.error('[ipc] skills:generate failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.skillsSave,
    async (_event, projectPath: string, id: string, scope: 'project' | 'global', content: string) => {
      try {
        return await saveSkill(projectPath, id, scope, content)
      } catch (err) {
        console.error('[ipc] skills:save failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )

  // Commands
  ipcMain.handle(
    IPC_CHANNELS.commandsList,
    async (_event, projectPath: string) => {
      try {
        return await listCommands(projectPath)
      } catch (err) {
        console.error('[ipc] commands:list failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.commandsListInvocables,
    async (_event, projectPath: string | null, harnessId: string) => {
      try {
        return await listInvocables(projectPath, harnessId)
      } catch (err) {
        console.error('[ipc] commands:listInvocables failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.commandsGenerate,
    async (_event, prompt: string) => {
      try {
        return await generateCommandContent(prompt)
      } catch (err) {
        console.error('[ipc] commands:generate failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.commandsSave,
    async (
      _event,
      scope: 'project' | 'global',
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
  ipcMain.handle(
    IPC_CHANNELS.commandsRemove,
    async (_event, projectPath: string, cmd: SlashCommand) => {
      try {
        await removeCommand(projectPath, cmd)
        broadcastCommandsChanged()
      } catch (err) {
        console.error('[ipc] commands:remove failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.commandsAdopt,
    async (_event, projectPath: string, cmd: SlashCommand) => {
      try {
        await adoptCommand(projectPath, cmd, app.getPath('userData'))
        broadcastCommandsChanged()
      } catch (err) {
        console.error('[ipc] commands:adopt failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )

  // Factory reset
  ipcMain.handle(
    IPC_CHANNELS.resetExecute,
    async (_event, request: ResetRequest) => {
      try {
        const result = await executeReset(request)
        if (result.appSettingsCleared) await resetRemoteAccess()
        return result
      } catch (err) {
        console.error('[ipc] reset:execute failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )

  // Plugin config
  ipcMain.handle(IPC_CHANNELS.pluginsConfigGet, (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    return getPluginConfig(pluginId, getRawSqlite())
  },
  )
  ipcMain.handle(
    IPC_CHANNELS.pluginsConfigSet,
    async (event, pluginId: string, config: unknown) => {
      assertTrustedMainRenderer(event)
      try {
        return await setPluginConfig(pluginId, config, getRawSqlite())
      } catch (err) {
        console.error('[ipc] plugins:config:set failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )

  // Plugin management
  ipcMain.handle(IPC_CHANNELS.pluginsReplayUi, (event) => {
    assertTrustedMainRenderer(event)
    setWebContentsOnActiveHosts(event.sender)
  })
  ipcMain.handle(IPC_CHANNELS.pluginsList, (event) => {
    assertTrustedMainRenderer(event)
    const rows = listPlugins()
    return Promise.all(rows.map(async (row) => {
      const manifest = JSON.parse(row.manifest) as PluginManifest
      return {
        id: row.id,
        name: row.name,
        version: row.version,
        enabled: row.enabled === 1,
        source: row.source as PluginSource,
        pullRequestProvider: getActiveHost(row.id)?.supportsPullRequests(row.id) ?? false,
        status: getActiveHost(row.id) ? 'active' : (row.enabled === 1 && row.source === 'bundled' ? 'active' : 'inactive'),
        manifest: await localizeManifestFromDirectory(manifest, installedPluginRoot(manifest, row.dev_path)).catch(() => manifest),
        actionRequired: row.action_required === 1,
        grantedAuthority: JSON.parse(row.granted_authority),
        ...(row.dev_path ? { devPath: row.dev_path } : {}),
      }
    }))
  })

  ipcMain.handle(IPC_CHANNELS.pluginsPickAkpFile, async (event): Promise<string | null> => {
    assertTrustedMainRenderer(event)
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = win
      ? await dialog.showOpenDialog(win, {
          filters: [{ name: t('native.dialog.pluginFile.filterName'), extensions: ['akp'] }],
          properties: ['openFile'],
        })
      : await dialog.showOpenDialog({
          filters: [{ name: t('native.dialog.pluginFile.filterName'), extensions: ['akp'] }],
          properties: ['openFile'],
        })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle(IPC_CHANNELS.pluginsPrepareAkpInstall, async (event, opts: { filePath?: string; manifestUrl?: string }) => {
    assertTrustedMainRenderer(event)
    try {
      return await prepareAkpInstall(opts)
    } catch (err) {
      console.error('[ipc] plugins:prepareAkpInstall failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })

  ipcMain.handle(IPC_CHANNELS.pluginsConfirmAkpInstall, async (event, token: string) => {
    assertTrustedMainRenderer(event)
    try {
      const isDev = isPendingDevInstall(token)
      if (isDev && !settingsStore.get().pluginDeveloperMode) throw new Error(t('errors.ipc.pluginDeveloperModeIsDisabled'))
      const confirmation = await dialog.showMessageBox(BrowserWindow.fromWebContents(mainWebContents)!, {
        type: 'warning', buttons: [t('common.action.cancel'), t('common.action.install')], defaultId: 0, cancelId: 0,
        title: isDev ? t('native.dialog.pluginInstall.titleDev') : t('native.dialog.pluginInstall.title'),
        message: isDev ? t('native.dialog.pluginInstall.messageDev') : t('native.dialog.pluginInstall.message'),
        detail: t('native.dialog.pluginInstall.detail'),
      })
      if (confirmation.response !== 1) throw new Error(t('errors.ipc.pluginInstallationCancelled'))
      await confirmAkpInstall(token)
    } catch (err) {
      console.error('[ipc] plugins:confirmAkpInstall failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })

  ipcMain.handle(IPC_CHANNELS.pluginsDeveloperModeGet, (event) => {
    assertTrustedMainRenderer(event)
    return settingsStore.get().pluginDeveloperMode
  })

  ipcMain.handle(IPC_CHANNELS.pluginsDeveloperModeSet, async (event, enabled: boolean) => {
    assertTrustedMainRenderer(event)
    if (typeof enabled !== 'boolean') throw new InternalError('Developer mode must be a boolean')
    if (enabled) {
      const confirmation = await dialog.showMessageBox(BrowserWindow.fromWebContents(mainWebContents)!, {
        type: 'warning', buttons: [t('common.action.cancel'), t('native.dialog.developerMode.confirm')], defaultId: 0, cancelId: 0,
        title: t('native.dialog.developerMode.title'),
        message: t('native.dialog.developerMode.message'),
        detail: t('native.dialog.developerMode.detail'),
      })
      if (confirmation.response !== 1) return false
      settingsStore.setPluginDeveloperMode(true)
      return true
    }
    settingsStore.setPluginDeveloperMode(false)
    await stopAllDevPlugins()
    return false
  })

  ipcMain.handle(IPC_CHANNELS.pluginsCancelAkpInstall, (event, token: string) => {
    assertTrustedMainRenderer(event)
    cancelAkpInstall(token)
  })

  ipcMain.handle(IPC_CHANNELS.pluginsLoadDev, async (event, dirPath?: string) => {
    assertTrustedMainRenderer(event)
    if (!settingsStore.get().pluginDeveloperMode) throw new Error(t('errors.ipc.enablePluginDeveloperModeInSettings'))
    try {
      let resolvedPath = dirPath
      if (!resolvedPath) {
        const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
        const result = win
          ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
          : await dialog.showOpenDialog({ properties: ['openDirectory'] })
        if (result.canceled || !result.filePaths[0]) return
        resolvedPath = result.filePaths[0]
      }
      return await prepareDevPluginInstall(resolvedPath)
    } catch (err) {
      console.error('[ipc] plugins:loadDev failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })

  ipcMain.handle(IPC_CHANNELS.pluginsUnloadDev, async (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    try {
      await unloadDevPlugin(pluginId)
    } catch (err) {
      console.error('[ipc] plugins:unloadDev failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })

  ipcMain.handle(IPC_CHANNELS.pluginsUninstall, async (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    try {
      await uninstallPlugin(pluginId)
    } catch (err) {
      console.error('[ipc] plugins:uninstall failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })

  ipcMain.handle(IPC_CHANNELS.pluginsEnable, async (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    try {
      await enablePlugin(pluginId)
    } catch (err) {
      console.error('[ipc] plugins:enable failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })

  ipcMain.handle(IPC_CHANNELS.pluginsApprovePermissions, async (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    try {
      await approvePluginPermissions(pluginId)
    } catch (err) {
      console.error('[ipc] plugins:approvePermissions failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })

  ipcMain.handle(IPC_CHANNELS.pluginsDisable, async (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    try {
      await disablePlugin(pluginId)
    } catch (err) {
      console.error('[ipc] plugins:disable failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })

  ipcMain.handle(IPC_CHANNELS.pluginsCheckUpdates, async (event) => {
    assertTrustedMainRenderer(event)
    try {
      const updates = await checkForUpdates()
      return updates.map(({ pluginId, currentVersion, availableVersion, releaseNotes }) => ({
        pluginId,
        currentVersion,
        availableVersion,
        releaseNotes,
      }))
    } catch (err) {
      console.error('[ipc] plugins:checkUpdates failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })

  ipcMain.handle(IPC_CHANNELS.pluginsUpdate, async (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    try {
      const updates = await checkForUpdates()
      const entry = updates.find((u) => u.pluginId === pluginId)
      if (!entry) throw new Error(t('errors.ipc.noUpdateAvailableForPlugin', { pluginId }))
      return await updatePlugin(pluginId, entry.release)
    } catch (err) {
      console.error('[ipc] plugins:update failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })

  ipcMain.handle(
    IPC_CHANNELS.pluginsInvoke,
    async (event, pluginId: string, commandId: string, args?: unknown) => {
      assertTrustedMainRenderer(event)
      const host = getActiveHost(pluginId)
      if (!host) throw new Error(t('errors.ipc.providerNotAvailable'))
      return host.invokeCommand(commandId, args)
    },
  )

  // Remote sources
  ipcMain.handle(IPC_CHANNELS.remotesDetect, (_event, projectPath: string) =>
    detectRemoteSources(projectPath),
  )

  // Session registry — persisted sessions + resume + delete + touch
  // Reset any sessions left mid-flight by a previous process, then prune old ones.
  sessionRegistry.resetStaleRunning()
  flushInProgressTokens()
  sessionRegistry.pruneExpiredIfEnabled()

  ipcMain.handle(
    IPC_CHANNELS.sessionsAssignmentActivity,
    (_event, parentId: string) => listAssignments(parentId).map(({ id, workerSessionId, status, delivery, result, createdAt }) =>
      ({ id, workerSessionId, status, delivery, result, createdAt })),
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsListPersisted,
    (_event, projectPath: string | null) => sessionRegistry.listSessions(projectPath),
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsGetByLocalId,
    (_event, localId: string) => sessionRegistry.getSession(localId) ?? null,
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsResume,
    async (_event, localId: string) => {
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
  ipcMain.handle(
    IPC_CHANNELS.sessionsDeletePersisted,
    async (_event, localId: string) => {
      const session = sessionRegistry.getSession(localId)
      if (session) {
        await removeSessionFromPlans(session.projectPath, localId).catch(() => {})
      }
      forgetSessionApprovals(localId)
      await sessionRegistry.deleteSession(localId)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsTouchPersisted,
    (_event, localId: string) => {
      sessionRegistry.touchSession(localId)
    },
  )
  ipcMain.handle(IPC_CHANNELS.sessionsReopen, async (event, id: string, source?: {
    sdkSessionId: string; projectPath: string | null; harnessId: string
  }) => {
    assertTrustedMainRenderer(event)
    if (source) {
      const { sdkSessionId, projectPath, harnessId } = source
      const summary = (await listSessions(projectPath)).find(s => s.id === sdkSessionId && s.harnessId === harnessId)
      if (!summary || !summary.messageCount) throw new Error(t('errors.ipc.theOriginalConversationIsUnavailable'))
      if (sessionRegistry.getSession(id) || sessionRegistry.getAgent(id) ||
          sessionRegistry.listTrackedSdkIds(projectPath).includes(sdkSessionId)) throw new Error(t('errors.ipc.openTheExistingTrackedSessionInstead'))
      const common = { localId: id, harnessId, initialPrompt: summary.firstUserMessage ?? '', model: summary.model,
        status: 'idle' as const, startedAt: summary.startedAt, lastActivityAt: Date.now() }
      getRawSqlite().transaction(() => {
        sessionRegistry.registerSession({ ...common, projectPath, worktreePath: null, branch: summary.gitBranch,
          title: null, effort: null, permissionMode: null, agencyId: null, agencyScope: null, agencyName: null,
          lastUserMessageAt: null, workItem: null, planState: null })
        sessionRegistry.registerAgent({ ...common, sessionLocalId: id, sdkSessionId: null,
          roleId: null, roleName: null, roleInstanceIndex: null, isEntryPoint: true })
        sessionRegistry.updateAgent(id, { transcriptHistory: [{ harnessId, sdkSessionId }] })
      })()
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
  ipcMain.handle(IPC_CHANNELS.sessionsContextImage, (event, id: string, key: string) => {
    assertTrustedMainRenderer(event)
    const image = imageBlocks(id, [key])[0]!.source
    return 'data:' + image.media_type + ';base64,' + image.data
  })
  ipcMain.handle(IPC_CHANNELS.sessionsPreviewContext, (event, id, harness, model) => {
    assertTrustedMainRenderer(event)
    return previewContext(id, harness, model)
  })
  ipcMain.handle(IPC_CHANNELS.sessionsSaveContext, (event, id, choice) => {
    assertTrustedMainRenderer(event)
    return saveContext(id, choice)
  })
  ipcMain.handle(IPC_CHANNELS.sessionsSetModel, (event, localId, model, harnessId, choice) => {
    assertTrustedMainRenderer(event)
    return setModel(localId, model, harnessId, choice)
  })
  ipcMain.handle(IPC_CHANNELS.sessionsSetResponseLanguage, (event, sessionLocalId: unknown, language: unknown) => {
    assertTrustedMainRenderer(event)
    if (typeof sessionLocalId !== 'string' || !isResponseLanguage(language)) throw new InternalError('invalid response language request')
    setResponseLanguage(sessionLocalId, language)
  })
  ipcMain.handle(
    IPC_CHANNELS.sessionsSetEffort,
    async (_event, localId: string, effort: RoleEffort) => {
      try {
        return await setEffort(localId, effort)
      } catch (err) {
        console.error('[ipc] sessions:setEffort failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsSetPermissionMode,
    async (_event, localId: string, mode: PermissionMode) => {
      try {
        return await setPermissionMode(localId, mode)
      } catch (err) {
        console.error('[ipc] sessions:setPermissionMode failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(IPC_CHANNELS.sessionsListUsageLimitHolds, () => listUsageLimitHolds())
  ipcMain.handle(
    IPC_CHANNELS.sessionsSetUsageLimitAutoContinue,
    (_event, agentLocalId: string, enabled: boolean) => setUsageLimitAutoContinue(agentLocalId, enabled),
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsContinueAfterUsageLimit,
    (_event, agentLocalId: string) => continueAfterUsageLimit(agentLocalId),
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsDeleteHistorical,
    (_event, projectPath: string | null, sessionId: string) =>
      deleteHistoricalSession(projectPath, sessionId),
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsDeleteAllHistorical,
    (_event, projectPath: string | null) => deleteAllHistoricalSessions(projectPath),
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsDeleteAllPersisted,
    async (_event, projectPath: string | null) => {
      await removeAllSessionsFromPlans(projectPath).catch(() => {})
      await sessionRegistry.deleteAllForProject(projectPath)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsGetAgents,
    (_event, sessionLocalId: string) => sessionRegistry.listAgentsBySession(sessionLocalId),
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsListTrackedSdkIds,
    (_event, projectPath: string | null) => sessionRegistry.listTrackedSdkIds(projectPath),
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsAddAgent,
    async (_event, sessionLocalId: string, params: AddAgentParams) => {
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
  ipcMain.handle(
    IPC_CHANNELS.sessionsReconnectMcp,
    async (_event, agentLocalId: string) => {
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
  ipcMain.handle(
    IPC_CHANNELS.sessionsEditAndRerun,
    async (_event, agentLocalId: string, truncateFromUuid: string, newText: string, originalText?: string | null, attachments?: Attachment[]) => {
      try {
        await editAndRerun(agentLocalId, truncateFromUuid, newText, originalText, attachments)
      } catch (err) {
        console.error('[ipc] sessions:editAndRerun failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsUndoEditAndRerun,
    async (_event, agentLocalId: string) => {
      try {
        await undoEditAndRerun(agentLocalId)
      } catch (err) {
        console.error('[ipc] sessions:undoEditAndRerun failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsGeneratePrediction,
    async (event, request: ComposerPredictionRequest) => {
      assertTrustedMainRenderer(event)
      try {
        return await generateComposerPrediction(request)
      } catch (err) {
        console.error('[ipc] sessions:generatePrediction failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.sessionsCancelPrediction,
    (event, agentLocalId: string) => {
      assertTrustedMainRenderer(event)
      if (typeof agentLocalId === 'string') cancelComposerPrediction(agentLocalId)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.agenciesResume,
    async (_event, instanceId: string) => {
      try {
        return await resumeAgency(instanceId)
      } catch (err) {
        console.error('[ipc] agencies:resume failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.agenciesSetFallbackModel,
    async (_event, instanceId: string, model: string) => {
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
  // Git utilities
  ipcMain.handle(IPC_CHANNELS.reviewNotesList, (_event, session: string) => reviewNotesService.listReviewNotes(session))
  ipcMain.handle(IPC_CHANNELS.reviewNotesAdd, (_event, note: NewReviewNote) => reviewNotesService.addReviewNote(note))
  ipcMain.handle(IPC_CHANNELS.reviewNotesStatus, (_event, session: string, id: string, status: ReviewNote['status']) => reviewNotesService.setReviewNoteStatus(session, id, status))
  ipcMain.handle(IPC_CHANNELS.reviewNotesCompose, (_event, session: string, ids: string[]) => reviewNotesService.composeReviewNotes(session, ids))
  ipcMain.handle(IPC_CHANNELS.diffsRevert, (_event, worktree: string, agent: string, turn: number) => revertTurn(worktree, agent, turn))
  ipcMain.handle(IPC_CHANNELS.diffsGet, (_event, worktree: string, source: DiffSource) => diffService.getDiff(worktree, source))
  ipcMain.handle(IPC_CHANNELS.diffsTurns, (_event, worktree: string) => diffService.listTurns(worktree))
  ipcMain.handle(IPC_CHANNELS.diffsCommits, (_event, worktree: string, limit?: number) => diffService.listCommits(worktree, limit))
  ipcMain.handle(IPC_CHANNELS.gitGetBranch, (_event, projectPath: string) => {
    return getBranch(projectPath)
  })

  ipcMain.handle(IPC_CHANNELS.gitGetStatus, (_event, projectPath: string) => {
    return getStatus(projectPath)
  })

  ipcMain.handle(IPC_CHANNELS.gitStageFiles, (_event, projectPath: string, files: string[]) => {
    return stageFiles(projectPath, files)
  })

  ipcMain.handle(IPC_CHANNELS.gitUnstageFiles, (_event, projectPath: string, files: string[]) => {
    return unstageFiles(projectPath, files)
  })

  ipcMain.handle(IPC_CHANNELS.gitCommit, (_event, projectPath: string, message: string) => {
    return commit(projectPath, message)
  })

  ipcMain.handle(IPC_CHANNELS.gitPush, (_event, projectPath: string) => {
    return push(projectPath)
  })

  ipcMain.handle(IPC_CHANNELS.gitPull, (_event, projectPath: string) => {
    return pull(projectPath)
  })

  ipcMain.handle(IPC_CHANNELS.gitCreateBranch, (_event, projectPath: string, branchName: string) => {
    return createBranch(projectPath, branchName)
  })

  ipcMain.handle(IPC_CHANNELS.gitListBranches, async (_event, projectPath: string) => {
    try {
      return await listBranches(projectPath)
    } catch (err) {
      console.error('[ipc] git:listBranches failed:', err)
      return []
    }
  })

  ipcMain.handle(IPC_CHANNELS.gitIsRepo, (_event, projectPath: string) => {
    return isGitRepo(projectPath)
  })

  // Enforced here (not only in the renderer) — the mobile companion and future
  // callers hit the same channel. Changing HEAD under a running agent corrupts
  // its pinned-branch assumptions, but re-selecting the current branch is a
  // no-op and must allow multiple sessions to share that checkout. Path
  // comparison, not project identity: linked worktrees have independent HEADs.
  function hasLiveSessionAt(projectPath: string): boolean {
    const LIVE = new Set(['running', 'starting', 'blocked'])
    return sessionRegistry
      .listAllSessions()
      .some((s) => (s.worktreePath ?? s.projectPath) === projectPath && LIVE.has(s.status ?? ''))
  }

  ipcMain.handle(
    IPC_CHANNELS.gitSwitchBranch,
    async (_event, projectPath: string, name: string, opts?: SwitchBranchOptions): Promise<SwitchResult> => {
      const blocked = liveSessionBlocksBranchSwitch(
        hasLiveSessionAt(projectPath),
        await getBranch(projectPath),
        name,
      )
      if (blocked) return { ok: false, blocked: 'live-session' }
      return switchBranch(projectPath, name, opts)
    },
  )

  ipcMain.handle(
    IPC_CHANNELS.gitSwitchBranchCreate,
    (_event, projectPath: string, name: string, from?: string): Promise<SwitchResult> | SwitchResult => {
      if (hasLiveSessionAt(projectPath)) return { ok: false, blocked: 'live-session' }
      return switchBranchCreate(projectPath, name, from)
    },
  )

  ipcMain.handle(IPC_CHANNELS.gitSuggestCommits, (_event, projectPath: string) => {
    return suggestCommits(projectPath)
  })

  ipcMain.handle(IPC_CHANNELS.fsListDirectory, async (_event, dirPath: string) => {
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

  ipcMain.handle(IPC_CHANNELS.fsReadFile, async (_event, rootPath: unknown, filePath: unknown) => {
    if (typeof rootPath !== 'string' || typeof filePath !== 'string' || !path.isAbsolute(rootPath) || !(await isSearchableRoot(path.resolve(rootPath)))) {
      throw new Error(t('errors.ipc.fileOutsideProject'))
    }
    return readFileWithin(path.resolve(rootPath), filePath)
  })

  ipcMain.handle(IPC_CHANNELS.fsSearchFiles, async (_event, rootPath: unknown, query: unknown, limit: unknown) => {
    if (typeof rootPath !== 'string' || typeof query !== 'string') return []
    if (!path.isAbsolute(rootPath)) return []
    const root = path.resolve(rootPath)
    if (!(await isSearchableRoot(root))) {
      throw new Error(t('errors.ipc.fileSearchIsLimitedToRegistered'))
    }
    return searchFiles(root, query, limit)
  })

  ipcMain.handle(IPC_CHANNELS.fsWatchStart, (event, projectPath: string) => {
    startWatching(projectPath, event.sender.id)
  })

  ipcMain.handle(IPC_CHANNELS.fsWatchStop, (event, projectPath: string) => {
    stopWatching(projectPath, event.sender.id)
  })

  // Plans
  ipcMain.handle(IPC_CHANNELS.plansList, (_e, projectPath: string) => listPlans(projectPath))
  ipcMain.handle(IPC_CHANNELS.plansGet, (_e, projectPath: string, id: string) => getPlan(projectPath, id))
  ipcMain.handle(
    IPC_CHANNELS.plansCreate,
    (_e, projectPath: string, data: PlansCreateInput) => createPlan(projectPath, data),
  )
  ipcMain.handle(
    IPC_CHANNELS.plansUpdate,
    (_e, projectPath: string, id: string, patch: PlansUpdateInput) =>
      updatePlan(projectPath, id, patch),
  )
  ipcMain.handle(IPC_CHANNELS.plansDelete, (_e, projectPath: string, id: string) =>
    deletePlan(projectPath, id),
  )
  ipcMain.handle(IPC_CHANNELS.plansListJobs, (_e, projectPath: string, planId: string) =>
    listPlanJobs(projectPath, planId),
  )
  ipcMain.handle(
    IPC_CHANNELS.plansLinkSession,
    async (_e, projectPath: string, planId: string, sessionLocalId: string, stepId: string | null) => {
      if (!(await getPlan(projectPath, planId))) throw new Error(t('errors.ipc.planNotFound', { planId }))
      linkSessionToPlan(planId, sessionLocalId, stepId)
      broadcastPlanUpdated(projectPath, planId)
    },
  )
  ipcMain.handle(IPC_CHANNELS.policyGet, (_e, scope: EditableScope, projectPath: string | null) =>
    readPolicyFile(scope, projectPath),
  )
  ipcMain.handle(IPC_CHANNELS.policySave, (_e, scope: EditableScope, projectPath: string | null, rules: PolicyRule[]) =>
    writePolicyFile(scope, projectPath, rules),
  )
  ipcMain.handle(IPC_CHANNELS.policyAddRule, (_e, scope: EditableScope, projectPath: string | null, rule: PolicyRule) =>
    addPolicyRule(scope, projectPath, rule),
  )
  ipcMain.handle(IPC_CHANNELS.policyTest, async (_e, command: string, projectPath: string | null, roleId: string | null) => {
    const project = projectPath && !isGeneralProject(projectPath) ? projectPath : null
    const role = roleId ? (await listRoles(project)).find(r => r.id === roleId) : null
    const policy = await loadCommandPolicy({ projectPath: project, role })
    return toTestResult(evaluateCommand(command, policy), policy)
  })
  ipcMain.handle(IPC_CHANNELS.projectActionsGet, (_e, projectPath: string) =>
    getProjectActionsState(projectPath),
  )
  ipcMain.handle(IPC_CHANNELS.projectActionsSaveFile, (_e, projectPath: string, file: 'project' | 'local', text: string) =>
    saveProjectConfig(projectPath, file === 'local' ? 'local' : 'project', String(text)),
  )
  ipcMain.handle(IPC_CHANNELS.projectActionsTrust, (_e, projectPath: string, hash: string) =>
    trustProject(projectPath, hash),
  )
  ipcMain.handle(IPC_CHANNELS.projectActionsRevokeTrust, (_e, projectPath: string) =>
    revokeProjectTrust(projectPath),
  )
  ipcMain.handle(IPC_CHANNELS.projectActionsRun, async (_e, input: RunProjectActionInput): Promise<RunProjectActionResult> => {
    const worktreePath = await assertProjectWorktree(input.projectPath, input.worktreePath ?? input.projectPath)
    try {
      const { run } = await startAction({ projectPath: input.projectPath, worktreePath, actionId: input.actionId, trigger: 'user' })
      return { status: 'started', run }
    } catch (err) {
      if (err instanceof TrustRequiredError) return { status: 'untrusted', state: await getProjectActionsState(input.projectPath) }
      throw err
    }
  })
  ipcMain.handle(IPC_CHANNELS.projectActionsCancel, (_e, runId: string) => cancelRun(runId))
  ipcMain.handle(IPC_CHANNELS.projectActionsListRuns, (_e, filter: { projectPath?: string; worktreePath?: string; limit?: number }) =>
    listActionRuns(filter ?? {}),
  )
  ipcMain.handle(IPC_CHANNELS.approvalsList, (_e, filter: { sessionLocalId?: string }) =>
    approvalBroker.listPending(filter ?? {}),
  )
  ipcMain.handle(IPC_CHANNELS.approvalsDecide, (_e, input: ApprovalDecisionInput) =>
    approvalBroker.decide(input.id, input.optionId, 'desktop', input.message),
  )

  ipcMain.handle(IPC_CHANNELS.progressForSession, (_e, sessionLocalId: string) =>
    sessionActivity(sessionLocalId),
  )

  // Usage view
  ipcMain.handle(IPC_CHANNELS.usageGetSummary, (_e, request: UsageSummaryRequest): UsageSummary =>
    getUsageSummary(request),
  )
  ipcMain.handle(IPC_CHANNELS.usageGetScanStatus, (): UsageScanStatus => getUsageScanStatus())
  ipcMain.handle(IPC_CHANNELS.usageGetLimits, (_e, refresh: UsageLimitsRefresh): Promise<UsageLimitsEntry[]> =>
    getUsageLimits(refresh === 'force' || refresh === 'ifStale' ? refresh : 'cached'),
  )
  ipcMain.handle(IPC_CHANNELS.usageGetModelDetail, (_e, request: UsageModelDetailRequest): UsageModelDetail =>
    getUsageModelDetail(request),
  )
  ipcMain.handle(IPC_CHANNELS.usageGetRetention, (): UsageRetentionInfo => getUsageRetention())
  ipcMain.handle(IPC_CHANNELS.usageSetRetention, (_e, days: unknown): UsageRetentionInfo => {
    if (days !== null && !(typeof days === 'number' && Number.isInteger(days) && days > 0)) {
      throw new Error(t('errors.ipc.retentionMustBeAPositiveWhole'))
    }
    return setUsageRetention(days)
  })
  ipcMain.handle(IPC_CHANNELS.usageRescan, async (): Promise<UsageScanStatus> => {
    await scanUsage()
    return getUsageScanStatus()
  })

  // Cost ledger + pricing
  ipcMain.handle(IPC_CHANNELS.pricingGetTable, () => getAllPricing())

  ipcMain.handle(IPC_CHANNELS.pricingRefresh, async () => {
    await refreshFromLiteLLM()
    return getAllPricing()
  })

  ipcMain.handle(IPC_CHANNELS.modelsList, (_e, harnessId?: string) => getAvailableModels(harnessId))
  ipcMain.handle(IPC_CHANNELS.modelsRefresh, (_e, harnessId?: string) => refreshAvailableModels(harnessId))

  ipcMain.handle(IPC_CHANNELS.draftsGet, (_e, sessionLocalId: string) =>
    getDraft(sessionLocalId))
  ipcMain.handle(IPC_CHANNELS.draftsSet, (_e, sessionLocalId: string, text: string, attachments: Attachment[]) =>
    setDraft(sessionLocalId, text, attachments))
  ipcMain.handle(IPC_CHANNELS.draftsClear, (_e, sessionLocalId: string) =>
    clearDraft(sessionLocalId))

  ipcMain.handle(IPC_CHANNELS.statsGetAll, () => getAllStats())
  ipcMain.handle(IPC_CHANNELS.statsUpsert, (
    _e,
    sessionLocalId: string,
    totalTokens: number,
    totalCostUsd: number,
    turnCount: number,
    inProgressTokens: number,
  ) => upsertStats(sessionLocalId, totalTokens, totalCostUsd, turnCount, inProgressTokens))
  ipcMain.handle(IPC_CHANNELS.statsImportLegacy, (_e, entries: SessionStatRow[]) => {
    if (isStatsImported()) return
    for (const e of entries) {
      upsertStats(e.sessionLocalId, e.totalTokens, e.totalCostUsd, e.turnCount, e.inProgressTokens)
    }
    markStatsImported()
  })



  if (!app.isPackaged) {
    ipcMain.handle(IPC_CHANNELS.devRunMigrations, () => {
      const result = runMigrations(app.getVersion())
      console.log(`[dev] migrations: ${result.applied.length} applied`)
      return { applied: result.applied.length }
    })
  }

  // Provider-neutral work item bridge. The registry routes directly to the
  // installed provider identified by sourceId.
  ipcMain.handle(IPC_CHANNELS.workItemsList, async (_event, sourceId?: string) => {
    try {
      return await registry.list(sourceId)
    } catch (err) {
      console.error('[ipc] workItems:list failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.workItemsGet, async (_event, reference: { sourceId: string; itemId: string }) => {
    try {
      return await registry.get(reference)
    } catch (err) {
      console.error('[ipc] workItems:get failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(
    IPC_CHANNELS.workItemsUpdateStatus,
    async (_event, reference: { sourceId: string; itemId: string }, status: WorkItemStatus) => {
      try {
        return await registry.updateStatus(reference, status)
      } catch (err) {
        console.error('[ipc] workItems:updateStatus failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(IPC_CHANNELS.workItemsGetTransitions, async (_event, reference: { sourceId: string; itemId: string }) => {
    try {
      return await registry.getTransitions(reference)
    } catch (err) {
      console.error('[ipc] workItems:getTransitions failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(
    IPC_CHANNELS.workItemsTransition,
    async (_event, reference: { sourceId: string; itemId: string }, name: string) => {
      try {
        return await registry.transition(reference, name)
      } catch (err) {
        console.error('[ipc] workItems:transition failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.workItemsCreate,
    async (_event, sourceId: string, params: WorkItemCreateParams) => {
      try {
        return await registry.create(sourceId, params)
      } catch (err) {
        console.error('[ipc] workItems:create failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )

  // Harness
  ipcMain.handle(IPC_CHANNELS.harnessListAdapters, async (): Promise<HarnessInfo[]> => {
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

  ipcMain.handle(IPC_CHANNELS.harnessGetActive, async (): Promise<HarnessInfo> => {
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

  ipcMain.handle(IPC_CHANNELS.harnessSetActive, async (_e, id: string): Promise<void> => {
    harnessRegistry.setDefault(id)
    settingsStore.set({ harnessId: id })
  })

  ipcMain.handle(IPC_CHANNELS.harnessAuth, async (): Promise<HarnessAuthInfo[]> => {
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

  ipcMain.handle(IPC_CHANNELS.harnessConfigGet, async (_e, id: string): Promise<HarnessConfigurationState> => {
    const adapter = getHarness(id)
    const values = settingsStore.get().harnessConfig?.[id] ?? {}
    const secretFields: string[] = []
    for (const field of adapter.configuration?.fields ?? []) {
      if (field.type === 'secret' && await harnessSecrets.has(id, field.id)) secretFields.push(field.id)
    }
    return { values, secretFields }
  })

  ipcMain.handle(IPC_CHANNELS.harnessConfigSet, (_e, id: string, values: Record<string, string | boolean>) => {
    const adapter = getHarness(id)
    const allowed = new Set((adapter.configuration?.fields ?? []).filter((f) => f.type !== 'secret').map((f) => f.id))
    const sanitized = Object.fromEntries(Object.entries(values).filter(([key, value]) => allowed.has(key) && (typeof value === 'string' || typeof value === 'boolean')))
    const current = settingsStore.get().harnessConfig ?? {}
    settingsStore.set({ harnessConfig: { ...current, [id]: sanitized } })
    invalidateAvailableModels(id)
  })

  ipcMain.handle(IPC_CHANNELS.harnessConfigSecretSet, async (_e, id: string, fieldId: string, value: string) => {
    const field = getHarness(id).configuration?.fields.find((candidate) => candidate.id === fieldId)
    if (field?.type !== 'secret') throw new InternalError(`Unknown secret field '${fieldId}' for harness '${id}'`)
    await harnessSecrets.set(id, fieldId, value)
    invalidateAvailableModels(id)
  })

  ipcMain.handle(IPC_CHANNELS.harnessConfigSecretDelete, async (_e, id: string, fieldId: string) => {
    const field = getHarness(id).configuration?.fields.find((candidate) => candidate.id === fieldId)
    if (field?.type !== 'secret') throw new InternalError(`Unknown secret field '${fieldId}' for harness '${id}'`)
    await harnessSecrets.delete(id, fieldId)
    invalidateAvailableModels(id)
  })

  ipcMain.handle(IPC_CHANNELS.harnessAuthAction, async (_e, id: string) => {
    const adapter = getHarness(id)
    const command = adapter.authentication?.login
    if (!command) throw new Error(t('errors.ipc.doesNotProvideAnAuthenticationAction', { name: adapter.name }))
    return adapter.runCLI(command.args)
  })

  registerTerminalHandlers()

  ipcMain.handle(
    IPC_CHANNELS.notificationsTrigger,
    (_event, sessionLocalId: string, sessionTitle: string, silent: boolean) => {
      if (!Notification.isSupported()) return
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) return
      const n = new Notification({
        title: t('native.notification.sessionComplete'),
        body: sessionTitle || sessionLocalId,
        silent,
      })
      n.on('click', () => {
        win.show()
        win.focus()
        win.webContents.send(IPC_CHANNELS.notificationsNavigate, sessionLocalId)
      })
      n.show()
    },
  )

  startHarnessPluginWatcher()

  // Remote access. Tokens grant control of this computer, so every channel is
  // limited to the app's own renderer.
  ipcMain.handle(IPC_CHANNELS.remoteGetState, (event) => { assertTrustedMainRenderer(event); return getRemoteAccessState() })
  ipcMain.handle(IPC_CHANNELS.remoteConfigure, (event, client: RemoteClient, settings: RemoteEndpointSettings) => {
    assertTrustedMainRenderer(event)
    return configureEndpoint(client, settings)
  })
  ipcMain.handle(IPC_CHANNELS.remoteRegenerateCertificate, (event) => { assertTrustedMainRenderer(event); return regenerateCertificate() })
  ipcMain.handle(IPC_CHANNELS.remoteListTokens, (event) => { assertTrustedMainRenderer(event); return listTokens() })
  ipcMain.handle(IPC_CHANNELS.remoteIssueToken, (event, input: IssueRemoteTokenInput) => { assertTrustedMainRenderer(event); return issueRemoteToken(input) })
  ipcMain.handle(IPC_CHANNELS.remoteRevokeToken, (event, id: string) => { assertTrustedMainRenderer(event); return revokeRemoteToken(String(id)) })
  ipcMain.handle(IPC_CHANNELS.remoteListAudit, (event, limit?: number) => { assertTrustedMainRenderer(event); return listAudit(limit) })
  ipcMain.handle(IPC_CHANNELS.remoteChoosePemFile, async (event) => {
    assertTrustedMainRenderer(event)
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = { properties: ['openFile'] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : result.filePaths[0] ?? null
  })

  // macOS can recreate the main window without restarting the process.
  // Keep the global handler checks bound to exactly one live renderer.
  return (replacement: Electron.WebContents) => {
    if (!mainWebContents.isDestroyed()) throw new InternalError('Main window is still active')
    mainWebContents = replacement
    registerVoice(assertTrustedMainRenderer, replacement)
  }
}

function broadcastCommandsChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.commandsChanged)
  }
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

export function wirePluginEventRelay(win: BrowserWindow): void {
  const bus = getPluginEventBus()
  if (!bus) return
  const events: (keyof EventMap)[] = [
    'plugin.healthy',
    'plugin.unhealthy',
    'plugin.activated',
    'plugin.deactivated',
    'plugin.updated',
    'plugin.uninstalled',
    'task.selected',
    'job.started',
    'job.completed',
    'job.failed',
    'session.started',
    'session.completed',
    'settings.changed',
  ]
  const dispose = events.map(event => bus.on(event, (payload) => {
    if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.pluginEvent, event, payload)
  }))
  win.once('closed', () => dispose.forEach(unsubscribe => unsubscribe()))
}
