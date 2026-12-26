import { contextText } from '../../shared/session-context'
import { composeHistory, readAgentEvents } from '../../shared/transcript-history'
import { isOfferedPermissionMode } from '../../shared/ipc-contract'
import type {
  AccessLevel,
  AgencyScope,
  AppSettings,
  Approval,
  ApprovalDecider,
  Attachment,
  AvailableModel,
  PermissionMode,
  Plan,
  RoleEffort,
  Session,
  StartSessionParams,
  UsageGroupBy,
  UsageLimitHold,
  UsageLimitsRefresh,
  UsageRangeDays,
} from '../../shared/ipc-contract'
import { listAgencies } from '../agencies'
import { accessAllows, accessCeiling, assertAccess, sessionAccessLevel } from '../access-ceiling'
import { assertMayDecide, withPermittedOptions } from '../approval-access'
import {
  agentAccess,
  assertAgentAccess,
  continueAfterUsageLimit,
  dismissSessionError,
  getActiveSessionsBySessionLocalId,
  interruptSession,
  listActiveSessions,
  listQueued,
  listUsageLimitHolds,
  previewContext,
  removeQueued,
  sendInput,
  sendQueuedNow,
  setModel,
  setUsageLimitAutoContinue,
  startSession,
  steerInput,
  updateQueued,
} from '../agent'
import { approvalBroker } from '../approvals'
import { getCapabilities } from '../capabilities'
import { listCommands } from '../commands'
import { checkHarnessUpdates, getHarnessUpdatesState, updateHarness } from '../harness-updates'
import { getHarness, harnessRegistry } from '../harness/index'
import { listInvocables } from '../invocables'
import { buildMobileTimeline, type MobileTimelineEntry } from '../mobile-timeline'
import { getAvailableModels, getDefaultModel } from '../models'
import { generateAndPersistSessionTitle, startAgency } from '../orchestrator'
import { getPermissionModes } from '../permission-modes'
import { sessionActivity } from '../plan-orchestration'
import { getPlan, listPlans, removeSessionFromPlans } from '../plans'
import { listRoles } from '../roles'
import * as sessionRegistry from '../session-registry'
import { readSession } from '../sessions'
import { settingsStore } from '../settings'
import { recentProjectsStore } from '../store'
import { t } from '../translate'
import { getUsageLimits } from '../usage/limits'
import { getUsageSummary } from '../usage/summary'
import { workflowEngine } from '../workflows/runtime'
import { createWorktree } from '../worktrees'
import { redactValue } from './redact'
import { RemoteError } from './errors'

export { RemoteError } from './errors'
export { acceptsProtocol, connectionCapabilities, parseAttachments } from './protocol'

// Everything a remote client can do, independent of the transport. The mobile
// HTTP/WS server and the MCP endpoint are both thin adapters over this module.

const USAGE_RANGES: UsageRangeDays[] = [1, 7, 30, 90, 365]
const USAGE_GROUPS: UsageGroupBy[] = ['model', 'harness', 'project', 'source', 'role', 'agency']

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function orConflict<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw error instanceof RemoteError ? error : new RemoteError(409, messageOf(error))
  }
}

function pendingApprovalCounts(): Map<string, number> {
  const counts = new Map<string, number>()
  for (const approval of approvalBroker.listPending()) {
    counts.set(approval.sessionLocalId, (counts.get(approval.sessionLocalId) ?? 0) + 1)
  }
  return counts
}

function holdsBySession(): Map<string, UsageLimitHold[]> {
  const out = new Map<string, UsageLimitHold[]>()
  for (const hold of listUsageLimitHolds()) {
    const list = out.get(hold.sessionId) ?? []
    list.push(hold)
    out.set(hold.sessionId, list)
  }
  return out
}

/**
 * Resolve a client-supplied id to a registry Session. The id may be a session
 * localId, an sdkSessionId, or an agent localId (agency agents differ from the
 * session localId) — try each in turn.
 */
export function findSession(id: string): Session | null {
  const direct = sessionRegistry.getSession(id)
  if (direct) return direct
  const bySdk = sessionRegistry.getSessionBySdkId(id)
  if (bySdk) return bySdk
  const agent = sessionRegistry.getAgent(id)
  if (agent) return sessionRegistry.getSession(agent.sessionLocalId)
  return null
}

function requireSession(id: string, message = 'not found'): Session { // i18n-ignore: wire protocol
  const session = findSession(id)
  if (!session) throw new RemoteError(404, message)
  return session
}

function entryAgent(sessionLocalId: string) {
  const agents = sessionRegistry.listAgentsBySession(sessionLocalId)
  return agents.find((a) => a.handoff?.solo) ?? agents.find((a) => a.isEntryPoint) ?? agents[0]
}

/** Lets a limited caller tell the sessions it may drive from those it can only watch. */
function accessForLimited(sessionLocalId: string): { access?: AccessLevel } {
  return accessCeiling() ? { access: agentAccess(sessionLocalId) } : {}
}

// ─── Sessions ───────────────────────────────────────────────────────────────

export function listSessions() {
  const holds = holdsBySession()
  const approvals = pendingApprovalCounts()
  return sessionRegistry.listAllSessions().map((session) => ({
    ...session,
    usageLimitHolds: holds.get(session.localId) ?? [],
    pendingApprovals: approvals.get(session.localId) ?? 0,
    ...accessForLimited(session.localId),
  }))
}

export function getSessionDetail(id: string) {
  const session = requireSession(id)
  return {
    ...session,
    agents: sessionRegistry.listAgentsBySession(session.localId),
    usageLimitHolds: holdsBySession().get(session.localId) ?? [],
    supportsHandoff: true,
    ...accessForLimited(session.localId),
  }
}

export function getSessionStatus(id: string) {
  const session = requireSession(id)
  return {
    sessionId: session.localId,
    title: session.title,
    projectPath: session.projectPath,
    worktreePath: session.worktreePath,
    branch: session.branch,
    harnessId: session.harnessId ?? null,
    model: session.model,
    status: session.status,
    running: getActiveSessionsBySessionLocalId(session.localId).length > 0,
    lastActivityAt: session.lastActivityAt,
    queuedMessages: listQueued(session.localId).length,
    pendingApprovals: approvalBroker.listPending({ sessionLocalId: session.localId }),
    usageLimitHolds: holdsBySession().get(session.localId) ?? [],
    agents: sessionRegistry.listAgentsBySession(session.localId).map((agent) => ({
      id: agent.localId,
      status: agent.status,
      model: agent.model,
      isEntryPoint: agent.isEntryPoint,
    })),
  }
}

/**
 * Prose plus one collapsed entry per run of tool calls, oldest first. Paging
 * walks the list from the tail backwards: `before` is a uuid cursor.
 */
export async function readTranscriptPage(
  id: string,
  options: { limit?: number; before?: string | null } = {},
): Promise<MobileTimelineEntry[]> {
  const session = requireSession(id)
  const entry = entryAgent(session.localId)
  if (!entry?.sdkSessionId && !entry?.transcriptHistory) return []
  const events = await readAgentEvents(
    { ...entry, harnessId: entry.harnessId ?? session.harnessId },
    session.worktreePath ?? session.projectPath,
    readSession,
  )
  const timeline = buildMobileTimeline(t, events, id, entry.localId)
  const requested = options.limit ?? 0
  const limit = Number.isFinite(requested) && requested > 0 ? Math.min(requested, 200) : 25
  let end = timeline.length
  if (options.before) {
    const index = timeline.findIndex((e) => e.uuid === options.before)
    if (index >= 0) end = index
  }
  return timeline.slice(Math.max(0, end - limit), end)
}

export interface CreateSessionInput {
  projectPath: string
  prompt: string
  useWorktree?: boolean
  branch?: string
  model?: string
  harnessId?: string
  effort?: RoleEffort
  permissionMode?: PermissionMode
  roleId?: string
  /** `<scope>:<agency id>`; starts an agency instead of a solo session. */
  agencyKey?: string
  attachments?: Attachment[]
}

// Access levels from most to least, so a device that asks for nothing gets
// the most useful mode it may have.
const LIMITED_LEVELS: AccessLevel[] = ['edit', 'ask', 'read']

async function limitedMode(
  ceiling: AccessLevel,
  harnessId: string,
  requested: PermissionMode | undefined,
  projectPath: string,
): Promise<PermissionMode> {
  const levelOf = (mode: string) => sessionAccessLevel(harnessId, mode, projectPath)
  if (requested) {
    assertAccess(levelOf(requested))
    return requested
  }
  const offered = (await getPermissionModes(harnessId)).filter(isOfferedPermissionMode).map((mode) => mode.value)
  for (const level of LIMITED_LEVELS.filter((entry) => accessAllows(ceiling, entry))) {
    const matches = offered.filter((mode) => levelOf(mode) === level)
    // `dontAsk` refuses instead of asking, which reads as a broken session.
    const mode = matches.find((value) => value !== 'dontAsk') ?? matches[0]
    if (mode) return mode
  }
  throw new RemoteError(403, `${getHarness(harnessId).name} has no permission mode this device may use. Choose another harness.`) // i18n-ignore: wire protocol
}

export async function createSession(input: CreateSessionInput): Promise<{ sessionId: string }> {
  const { projectPath, model, harnessId, effort } = input
  // Slash commands and skills are resolved for the session's harness when
  // the prompt reaches the agent, exactly as on desktop.
  const prompt = input.prompt.trim()
  const branch = input.branch?.trim() ?? ''
  const useWorktree = input.useWorktree === true
  if (!projectPath) throw new RemoteError(400, 'projectPath required') // i18n-ignore: wire protocol
  if (!prompt) throw new RemoteError(400, 'prompt required') // i18n-ignore: wire protocol
  if (harnessId) {
    const adapter = harnessRegistry.get(harnessId)
    if (!adapter) throw new RemoteError(400, `Unknown harness: ${harnessId}`) // i18n-ignore: wire protocol
    const availability = await adapter.probeAvailability()
    if (!availability.available) {
      throw new RemoteError(400, availability.reason ?? `${adapter.name} is not available on this computer.`) // i18n-ignore: wire protocol
    }
  }

  const ceiling = accessCeiling()
  if (ceiling) {
    requireProject(projectPath)
    if (input.agencyKey) assertAccess('full')
  }
  const permissionMode = ceiling
    ? await limitedMode(ceiling, harnessId ?? getHarness().id, input.permissionMode, projectPath)
    : input.permissionMode

  if (input.agencyKey) {
    const separator = input.agencyKey.indexOf(':')
    const instance = await startAgency({
      projectPath,
      agencyId: input.agencyKey.slice(separator + 1),
      agencyScope: input.agencyKey.slice(0, separator) as AgencyScope,
      initialPrompt: prompt,
      useWorktree,
      ...(useWorktree && branch ? { branch } : {}),
      ...(model ? { model } : {}),
    })
    return { sessionId: instance.instanceId }
  }

  const role = input.roleId
    ? (await listRoles(projectPath)).find((r) => r.id === input.roleId) ?? null
    : null
  const worktreePath = useWorktree && branch
    ? (await createWorktree(projectPath, { branchRequest: branch })).path
    : undefined
  const params: StartSessionParams = {
    projectPath,
    ...(worktreePath ? { worktreePath } : {}),
    ...(role?.systemPrompt ? { systemPromptAppend: role.systemPrompt } : {}),
    initialPrompt: prompt,
    ...(model ? { model } : {}),
    ...(harnessId ? { harnessId } : {}),
    ...(effort ? { effort } : {}),
    ...(permissionMode ? { permissionMode } : {}),
    ...(role?.name ? { roleName: role.name } : {}),
    ...(role?.id ? { roleId: role.id } : {}),
    ...(input.attachments?.length ? { initialAttachments: input.attachments } : {}),
  }
  const sessionId = await startSession(params)
  void generateAndPersistSessionTitle(sessionId, prompt)
  return { sessionId }
}

export async function deleteSession(id: string): Promise<void> {
  const session = requireSession(id)
  if (getActiveSessionsBySessionLocalId(session.localId).length > 0) {
    throw new RemoteError(409, 'session is running — stop it before deleting') // i18n-ignore: wire protocol
  }
  for (const agent of sessionRegistry.listAgentsBySession(session.localId)) assertAgentAccess(agent.localId)
  await removeSessionFromPlans(session.projectPath, session.localId).catch(() => {})
  await sessionRegistry.deleteSession(session.localId)
}

export async function sendSessionInput(
  id: string,
  input: { text: string; attachments?: Attachment[]; delivery?: unknown },
): Promise<void> {
  const attachments = input.attachments ?? []
  const delivery = input.delivery === undefined ? 'queue' : input.delivery
  if (!input.text && attachments.length === 0) throw new RemoteError(400, 'text or attachments required') // i18n-ignore: wire protocol
  if (delivery !== 'queue' && delivery !== 'steer') throw new RemoteError(400, 'delivery must be queue or steer') // i18n-ignore: wire protocol
  const session = findSession(id)
  const entry = session ? entryAgent(session.localId) : undefined
  if (!entry) throw new RemoteError(404, 'entry-point agent not found')
  if (delivery === 'steer') await steerInput(entry.localId, input.text, attachments)
  else await sendInput(entry.localId, input.text, attachments)
}

/** Returns false when nothing was running. */
export function stopSession(id: string): Promise<boolean> {
  return interruptSession(id)
}

export async function switchSessionTarget(
  id: string,
  input: { harnessId?: unknown; model?: unknown; revision?: unknown },
) {
  const session = requireSession(id, 'Session not found') // i18n-ignore: wire protocol
  const { harnessId, model, revision } = input
  if (typeof harnessId !== 'string' || !harnessRegistry.get(harnessId) || typeof model !== 'string' || !model) {
    throw new RemoteError(400, 'Choose an available harness and model.') // i18n-ignore: wire protocol
  }
  const agent = sessionRegistry.getAgent(id)
  if (!agent || agent.sessionLocalId !== session.localId) throw new RemoteError(400, 'Select a session agent.') // i18n-ignore: wire protocol
  const p = await previewContext(id, harnessId, model)
  if (revision === undefined) {
    return {
      revision: p.revision, agencyMode: p.agencyMode, role: p.role, harnessId, model, permission: p.permission, held: p.held,
      history: composeHistory(p.objective, p.recent, { notes: contextText(p.notes), activity: p.activity, omitted: p.omitted, search: !p.agencyMode && p.notes.search }), missing: p.missing, search: p.notes.search,
      images: p.images.filter((i) => p.notes.images.includes(i.digest)).map((i) => i.name),
      imageInput: p.imageInput, pendingImages: p.pendingImages.length,
    }
  }
  if (revision !== p.revision) throw new RemoteError(409, 'Session changed. Review the target again.') // i18n-ignore: wire protocol
  return orConflict(async () => {
    const result = await setModel(id, model, harnessId, { ...p.notes, revision: p.revision })
    if (!result.ok) throw new RemoteError(409, result.message)
    return result
  })
}

/**
 * The agent's own todo list plus, when the session is a job of a plan, that
 * plan's steps and the job's latest progress and push review.
 */
export async function getSessionPlan(id: string) {
  const session = requireSession(id)
  const activity = sessionActivity(session.localId)
  const plan = activity.planId && session.projectPath
    ? await getPlan(session.projectPath, activity.planId)
    : null
  const latestReview = activity.reviews[0] ?? null
  return {
    todos: session.planState ?? [],
    plan: plan
      ? {
          id: plan.id,
          planRef: plan.planRef ?? null,
          title: plan.title,
          status: plan.status,
          steps: plan.steps.map((step) => ({ id: step.id, title: step.title, status: step.status })),
        }
      : null,
    progress: activity.progress.slice(0, 10).map((p) => ({
      id: p.id, state: p.state, note: p.note, stepId: p.stepId, createdAt: p.createdAt,
    })),
    latestReview: latestReview
      ? {
          verdict: latestReview.verdict,
          summary: latestReview.summary,
          findings: latestReview.findings.length,
          createdAt: latestReview.createdAt,
        }
      : null,
  }
}

// ─── Queue and usage-limit holds ────────────────────────────────────────────

export function listSessionQueue(id: string) {
  return listQueued(requireSession(id).localId)
}

export async function sendSessionQueueNow(id: string): Promise<void> {
  const session = requireSession(id)
  await sendQueuedNow(session.localId, { adopt: true })
  sessionRegistry.touchSessionUserMessage(session.localId)
}

// Removing or editing races delivery: once the agent has taken the message
// these throw, and clients show that as a conflict, not a failure.
export function removeQueuedMessage(id: string): Promise<void> {
  return orConflict(() => removeQueued(id))
}

export function updateQueuedMessage(id: string, text: unknown): Promise<void> {
  if (typeof text !== 'string') throw new RemoteError(400, 'text required') // i18n-ignore: wire protocol
  return orConflict(() => updateQueued(id, text.trim()))
}

export function continueUsageLimit(agentLocalId: string): Promise<void> {
  return continueAfterUsageLimit(agentLocalId)
}

/** Clears a usage limit or error without running anything. `id` is a session or one of its agents. */
export async function dismissError(id: string): Promise<void> {
  const session = requireSession(id)
  const agents = sessionRegistry.listAgentsBySession(session.localId)
  const target = agents.some((agent) => agent.localId === id) ? id : session.localId
  for (const agent of agents) if (target === session.localId || agent.localId === target) assertAgentAccess(agent.localId)
  await orConflict(async () => dismissSessionError(target))
}

export function setAutoContinue(agentLocalId: string, enabled: unknown): UsageLimitHold {
  if (typeof enabled !== 'boolean') throw new RemoteError(400, 'enabled required') // i18n-ignore: wire protocol
  assertAgentAccess(agentLocalId)
  const hold = setUsageLimitAutoContinue(agentLocalId, enabled)
  if (!hold) throw new RemoteError(409, 'The session is no longer waiting on a usage limit.') // i18n-ignore: wire protocol
  return hold
}

// ─── Approvals ──────────────────────────────────────────────────────────────

export function listApprovals(sessionId?: string | null): object[] {
  return approvalBroker.listPending(sessionId ? { sessionLocalId: requireSession(sessionId).localId } : {}).map(withPermittedOptions)
}

export function decideApproval(
  id: string,
  input: { optionId?: unknown; message?: unknown },
  decidedBy: Extract<ApprovalDecider, 'mobile' | 'mcp'>,
): Approval {
  if (typeof input.optionId !== 'string') throw new RemoteError(400, 'optionId required') // i18n-ignore: wire protocol
  const message = typeof input.message === 'string' && input.message.trim() ? input.message.trim() : undefined
  assertMayDecide(id, input.optionId, message)
  let decided: Approval | null
  try {
    decided = approvalBroker.decide(id, input.optionId, decidedBy, message)
  } catch (error) {
    throw new RemoteError(409, messageOf(error))
  }
  // Someone else (desktop, a timeout) answered first.
  if (!decided) throw new RemoteError(409, 'approval is no longer pending') // i18n-ignore: wire protocol
  return decided
}

/** Gates of waiting workflow runs. Letting one through continues the run with the owner's rights. */
export function listWorkflowGates(): object[] {
  const permitted = accessCeiling() === null
  return workflowEngine.waitingGates().map((gate) => ({ ...gate, permitted }))
}

export function decideWorkflowGate(input: { runId?: unknown; stepId?: unknown; attempt?: unknown; approved?: unknown }): { ok: true } {
  const { runId, stepId, attempt, approved } = input
  if (typeof runId !== 'string' || typeof stepId !== 'string' || !Number.isInteger(attempt) || typeof approved !== 'boolean') {
    throw new RemoteError(400, 'runId, stepId, attempt, and approved required') // i18n-ignore: wire protocol
  }
  if (approved && accessCeiling()) throw new RemoteError(403, 'This device can only reject a workflow step. Approve it on a device with full access.') // i18n-ignore: wire protocol
  if (!workflowEngine.decideGate(runId, stepId, attempt as number, approved)) throw new RemoteError(409, 'the workflow no longer waits for this answer') // i18n-ignore: wire protocol
  return { ok: true }
}

// ─── Usage ──────────────────────────────────────────────────────────────────

export function getLimits(refresh?: string | null) {
  const mode: UsageLimitsRefresh = refresh === 'force' || refresh === 'ifStale' ? refresh : 'cached'
  return getUsageLimits(mode)
}

/** Chart series are dropped: remote clients show totals and ranked rows only. */
export function getUsage(rangeDays: number, groupBy: string | null) {
  if (!USAGE_RANGES.includes(rangeDays as UsageRangeDays) || !USAGE_GROUPS.includes(groupBy as UsageGroupBy)) {
    throw new RemoteError(400, 'rangeDays and groupBy required') // i18n-ignore: wire protocol
  }
  const { series: _series, ...summary } = getUsageSummary({
    rangeDays: rangeDays as UsageRangeDays,
    groupBy: groupBy as UsageGroupBy,
    projectPath: null,
  })
  return summary
}

// ─── Harness updates ────────────────────────────────────────────────────────

export { checkHarnessUpdates, getHarnessUpdatesState }

/**
 * Updates can outlast any reasonable request timeout, so this answers at once
 * and progress follows through `subscribeHarnessUpdates`.
 */
export function beginHarnessUpdate(harnessId: string) {
  const state = getHarnessUpdatesState().harnesses.find((h) => h.harnessId === harnessId)
  if (!state) throw new RemoteError(400, `Unknown harness: ${harnessId}`) // i18n-ignore: wire protocol
  if (!state.canUpdate) {
    throw new RemoteError(400, state.updateCommand
      ? `${state.harnessName} can't be updated from AgentKeeper. Run \`${state.updateCommand}\` on the desktop.` // i18n-ignore: wire protocol
      : `${state.harnessName} was installed by a tool AgentKeeper doesn't recognize.`) // i18n-ignore: wire protocol
  }
  if (state.activity === 'updating') throw new RemoteError(409, `${state.harnessName} is already updating.`) // i18n-ignore: wire protocol
  void updateHarness(harnessId).catch((error) => console.warn(`[remote] ${harnessId} update failed:`, error))
  return { ...state, activity: 'updating' as const }
}

// ─── Settings and launch options ────────────────────────────────────────────

/** App settings without remote-access configuration and with secrets masked. */
export function publicSettings(): Record<string, unknown> {
  const { mobileServer: _mobile, mcpEndpoint: _mcp, ...rest } = settingsStore.get() satisfies AppSettings
  return redactValue(rest) as Record<string, unknown>
}

function modelOption(m: AvailableModel) {
  return { value: m.value, label: m.label, effortLevels: m.effortLevels ?? [], defaultEffort: m.defaultEffort ?? null }
}

// Every harness ships with its own models and capabilities so the phone can
// switch harness from cached options without another round trip.
export async function listHarnessOptions(projectPath: string | null = null) {
  const { lastUsedModels } = settingsStore.get()
  return Promise.all(harnessRegistry.list().map(async (adapter) => {
    const availability = await adapter.probeAvailability()
    const capabilities = await getCapabilities(adapter.id)
    return {
      id: adapter.id,
      name: adapter.name,
      available: availability.available,
      unavailableReason: availability.reason ?? null,
      effort: capabilities.effort,
      permissionModes: capabilities.permissionModes,
      permissionModeOptions: (await getPermissionModes(adapter.id))
        .filter(isOfferedPermissionMode)
        .map((m) => ({
          value: m.value,
          label: m.label,
          isDefault: m.isDefault ?? false,
          access: sessionAccessLevel(adapter.id, m.value, projectPath),
        })),
      agencies: capabilities.agencies,
      models: availability.available ? (await getAvailableModels(adapter.id)).models.map(modelOption) : [],
      defaultModel: lastUsedModels?.[adapter.id] ?? (availability.available ? await getDefaultModel(adapter.id) : 'default'),
    }
  }))
}

/**
 * Options for the new-session form. Roles, agencies, and commands are
 * per-project, so they are included only when a project is given.
 */
export async function getNewSessionOptions(projectPath: string | null) {
  const settings = settingsStore.get()
  const { models } = await getAvailableModels()
  return {
    projects: recentProjectsStore.list(),
    focusedProjectPath: recentProjectsStore.getFocused(),
    models: models.map(modelOption),
    defaultModel: settings.lastUsedModels?.[settings.harnessId ?? ''] ?? settings.defaultModel,
    defaultEffort: settings.defaultEffort,
    defaultUseWorktree: settings.defaultUseWorktree,
    // Pre-per-model iOS builds read one list; give them the default model's.
    efforts: (models.find((m) => m.isDefault) ?? models[0])?.effortLevels ?? [],
    // Pre-per-harness iOS builds read one list; give them the default harness's.
    permissionModes: (await getPermissionModes()).filter(isOfferedPermissionMode).map((m) => m.value),
    harnesses: await listHarnessOptions(projectPath),
    defaultHarnessId: getHarness().id,
    ...(projectPath
      ? {
          roles: await listRoles(projectPath),
          agencies: await listAgencies(projectPath),
          commands: await listCommands(projectPath),
        }
      : {}),
  }
}

export function listSessionCommands(id: string) {
  return listCommands(requireSession(id).projectPath)
}

// The composer's `/` menu for one harness: commands plus skills, named the
// way prepareInput expects when the prompt reaches the agent.
export function listSessionInvocables(id: string) {
  const session = requireSession(id)
  return listInvocables(session.projectPath, session.harnessId ?? getHarness().id)
}

export function listProjectInvocables(projectPath: string | null, requestedHarnessId: string | null) {
  const harnessId = requestedHarnessId || getHarness().id
  if (!harnessRegistry.get(harnessId)) throw new RemoteError(400, `Unknown harness: ${harnessId}`) // i18n-ignore: wire protocol
  return listInvocables(projectPath, harnessId)
}

// ─── Projects, plans, runtimes ──────────────────────────────────────────────

export function listProjects() {
  return recentProjectsStore.list()
}

/** Remote callers may only act on projects the user added to AgentKeeper. */
export function requireProject(projectPath: string): string {
  const project = recentProjectsStore.list().find((p) => p.path === projectPath)
  if (!project) throw new RemoteError(404, `Unknown project: ${projectPath}. Use a path from list_projects.`) // i18n-ignore: wire protocol
  return project.path
}

async function plansIn(projectPath: string | null): Promise<Array<Plan & { projectPath: string }>> {
  const paths = projectPath ? [requireProject(projectPath)] : recentProjectsStore.list().map((p) => p.path)
  const lists = await Promise.all(paths.map(async (path) => (await listPlans(path)).map((plan) => ({ ...plan, projectPath: path }))))
  return lists.flat()
}

export async function listPlanSummaries(projectPath: string | null) {
  return (await plansIn(projectPath)).map((plan) => ({
    id: plan.id,
    projectPath: plan.projectPath,
    planRef: plan.planRef ?? null,
    title: plan.title,
    status: plan.status,
    updatedAt: plan.updatedAt,
    steps: plan.steps.length,
    completedSteps: plan.steps.filter((step) => step.status === 'complete').length,
  }))
}

export async function getPlanById(id: string) {
  const plan = (await plansIn(null)).find((p) => p.id === id)
  if (!plan) throw new RemoteError(404, `Unknown plan: ${id}`) // i18n-ignore: wire protocol
  return plan
}

export function listRuntimes() {
  return listActiveSessions().map(({ workItem: _workItem, ...runtime }) => runtime)
}

