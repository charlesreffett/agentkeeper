import type { RemoteOutbound } from '../shared/remote-assignment'
import { chooseWorker, repositoryId } from './worker-placement'
import { recentProjectsStore } from './store'
import { remoteTargets } from './peers'
import { integrateAssignments } from './integrate-assignments'
import { shareRevision } from './remote-git'
import { canLead, inboundAssignment, updateInboundAssignment } from './remote-workers'
import { awaitingCode, remoteAssignment, returnedCode, startRemoteAssignment, cancelRemoteAssignment } from './remote-assignments'
import { stripSessionNote } from '../shared/session-language'
import { readContext, imageBlocks } from './context-store'
import { readAgentEvents, visibleText } from '../shared/transcript-history'
import { readSession as readNativeTranscript } from './sessions'
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { markAssignmentDelivery, getAssignment, listAssignments, queueAssignment, requeueUnstartedAssignment, updateAssignment } from './session-assignments'
import { accessCeiling, assertAccess, modeAccess } from './access-ceiling'
import { unrestrictedDelegation, permissionModeFor } from './permission-modes'
import { createSdkMcpServer, tool, type SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import { getHarness } from './harness/index'
import { getAvailableModels, getDefaultModel } from './models'
import { z } from 'zod'
import type {
  AgencyInstance,
  AgencyInstanceSession,
  AgencyRoleCapacity,
  AgencyScope,
  OnFailurePolicy,
  RoleEffort,
  RoleSlot,
  StartAgencyParams,
} from '../shared/ipc-contract'
import { isGeneralProject } from '../shared/ipc-contract'
import { listAgencies } from './agencies'
import { listRoles } from './roles'
import { sessionNames } from './session-names'
import { createWorktree, setWorktreeOwner, worktreeHead } from './worktrees'
import {
  broadcastAgencyScaling,
  broadcastStatus,
  getActiveSession,
  sendInput,
  setAgentStatus,
  startSession,
  waitForNextIdle,
  interruptSession,
  terminateSession,
  removeQueued,
  listQueued,
} from './agent'
import * as registry from './session-registry'
import type { Agent } from './session-registry'
import { createPlan, updatePlan, getPlanByRef, linkSessionToPlan } from './plans'
import { describePlanForAgent, formatReview, recordProgress, resolveCaller, reviewPush } from './plan-orchestration'
import path from 'node:path'
import type { ActionRun } from '../shared/ipc-contract'
import { stripAnsi, type ResolvedProjectAction } from '../shared/project-config'
import { loadProjectConfig, resolveActionCwd } from './project-config'
import { authorizeAgentAction } from './project-action-auth'
import { TrustRequiredError, trustStateOf } from './project-trust'
import { listRuns as listActionRuns, publishNotice, requireTrustedAction, runAction } from './project-actions'
import { t, InternalError } from './translate'
import { browserAgentTools } from './runtime/browser-port'
import { settingsStore } from './settings'

interface AgencyRoleRestartParams {
  systemPromptAppend: string
  harnessId: string
  model: string | undefined
  effort: string | undefined
}

/** Harness/model/effort are role-wide; the preamble is not, so it lives per instance. */
interface RoleRestartBase {
  harnessId: string
  model: string | undefined
  effort: string | undefined
}

/** `flushing` is not routable: the instance has finished its task but is still
 *  mid-turn writing its reasoning out, and injecting there would interleave two
 *  conversations on one session. `retired` is suspended — it stays in the pool
 *  for its id, but frees its slot against the role ceiling. */
type InstanceState = 'active' | 'flushing' | 'retired'

interface AgentInstance {
  localId: string
  roleId: string
  instanceIndex: number
  instanceId: string
  /** Spawned above the role's floor — eligible for reclaim. */
  elastic: boolean
  state: InstanceState
}

/** Backstop so an orchestrator bug degrades to an error string instead of a
 *  permanent hang. Generous — a peer legitimately works for many minutes. */
const SEND_MESSAGE_TIMEOUT_MS =
  Number(process.env['AGENTKEEPER_SEND_MESSAGE_TIMEOUT_MS']) || 15 * 60_000

function timeoutLabel(): string {
  return SEND_MESSAGE_TIMEOUT_MS >= 60_000
    ? `${Math.round(SEND_MESSAGE_TIMEOUT_MS / 60_000)} minutes`
    : `${Math.round(SEND_MESSAGE_TIMEOUT_MS / 1000)} seconds`
}

interface PendingMessage {
  /** Sender's local id — the drain must never deliver a queued message back to
   *  the instance that is blocked waiting on this very queue. */
  fromSessionId: string
  content: string
  resolve: (r: string) => void
  reject: (e: Error) => void
}

interface RuntimeAgency {
  instanceId: string
  agencyId: string
  agencyScope: AgencyScope
  agencyName: string
  projectPath: string | null
  worktreePath: string | null
  branch: string | null
  harnessId: string
  /** roleId → all spawned instances for this role, including retired ones */
  instancesByRole: Map<string, AgentInstance[]>
  /** roleId → highest instance index ever issued. Never decremented, so a
   *  reclaimed slot's id is never handed to a different agent. */
  nextIndexByRole: Map<string, number>
  /** localId → instance */
  sessionToInstance: Map<string, AgentInstance>
  /** Sessions currently handling a send_message delivery */
  busySessions: Set<string>
  /** Messages waiting for an idle slot by roleId */
  pendingByRole: Map<string, PendingMessage[]>
  /** Config snapshot keyed by roleId */
  roleSlots: Map<string, RoleSlot>
  allowedFlows: Set<string>
  /** localId → restart params. Keyed per instance because the context preamble
   *  carries the instance's own id; a role-keyed map collapses every instance
   *  onto whichever one was registered last. */
  restartParamsByInstance: Map<string, AgencyRoleRestartParams>
  restartBaseByRole: Map<string, RoleRestartBase>
  /** Retry attempt counts per roleId for onFailure:'retry' slots */
  retryCountByRole: Map<string, number>
  /** Roles with a floor restore in flight. Spawning is async, so without this
   *  a burst of retirements each observes the same pre-spawn deficit and
   *  collectively overshoots the floor. */
  restoringFloor: Set<string>
}

const instances = new Map<string, RuntimeAgency>()

/** Role model preferences predate multi-harness support and are generally
 * Claude model ids. Keep honoring them for Claude Code; on other harnesses the
 * explicitly selected session model is authoritative unless the role model is
 * already in that harness's provider/model namespace. */
function resolveAgencyRoleModel(
  harnessId: string,
  roleModel: string | null,
  sessionModel: string | undefined,
): string | undefined {
  if (harnessId === 'claude-code') return roleModel ?? sessionModel
  if (roleModel?.includes('/')) return roleModel
  return sessionModel
}
/** localId → instanceId — global index so createOrchestratorMcp can look up without inst ref */
const sessionToRuntimeId = new Map<string, string>()

const waitingFor = new Map<string, Set<string>>()

function runtimeOfSession(sessionId: string): RuntimeAgency | null {
  const id = sessionToRuntimeId.get(sessionId)
  return id ? (instances.get(id) ?? null) : null
}

function instanceOfSession(runtime: RuntimeAgency, sessionId: string): AgentInstance | null {
  return runtime.sessionToInstance.get(sessionId) ?? null
}

function wouldCycle(from: string, to: string): boolean {
  const visited = new Set<string>()
  const queue = [to]
  while (queue.length > 0) {
    const cursor = queue.shift()!
    if (visited.has(cursor)) continue
    visited.add(cursor)
    const targets = waitingFor.get(cursor)
    if (!targets) continue
    for (const t of targets) {
      if (t === from) return true
      queue.push(t)
    }
  }
  return false
}

function addWait(from: string, to: string): void {
  let set = waitingFor.get(from)
  if (!set) { set = new Set(); waitingFor.set(from, set) }
  set.add(to)
}

function removeWait(from: string, to: string): void {
  const set = waitingFor.get(from)
  if (!set) return
  set.delete(to)
  if (set.size === 0) waitingFor.delete(from)
}

function idleInstance(
  runtime: RuntimeAgency,
  roleId: string,
  exceptLocalId?: string,
): AgentInstance | null {
  const list = runtime.instancesByRole.get(roleId) ?? []
  return (
    list.find(
      (i) =>
        i.localId !== exceptLocalId &&
        i.state === 'active' &&
        !runtime.busySessions.has(i.localId),
    ) ?? null
  )
}

/** Instances occupying a slot against the role ceiling. Retired ones stay in
 *  the pool for their ids and history but no longer count. */
function liveCount(runtime: RuntimeAgency, roleId: string): number {
  return (runtime.instancesByRole.get(roleId) ?? []).filter((i) => i.state !== 'retired').length
}

/** Sizing resolved in one place. start, resume, the ceiling check, and the
 *  preamble each derived floor/ceiling separately before, and disagreed: start
 *  used `max ?? count` while resume used `max ?? count ?? 1`, so a min-only slot
 *  seeded a different population on resume than it did on start. */
function slotBounds(slot: RoleSlot | undefined): { floor: number; ceiling: number } {
  if (!slot) return { floor: 1, ceiling: 1 }
  if (slot.count !== undefined) return { floor: slot.count, ceiling: slot.count }
  const floor = slot.min ?? 1
  return { floor, ceiling: Math.max(floor, slot.max ?? floor) }
}

/** Live scaling state for a role. The single source for the routing log, the
 *  renderer badge, and the capacity footer handed back to a calling agent — a
 *  divergence between those three is what made the last fan-out run
 *  unfalsifiable. */
function roleCapacity(runtime: RuntimeAgency, roleId: string): AgencyRoleCapacity {
  const list = runtime.instancesByRole.get(roleId) ?? []
  const { floor, ceiling } = slotBounds(runtime.roleSlots.get(roleId))
  const active = list.filter((i) => i.state === 'active')
  const busy = active.filter((i) => runtime.busySessions.has(i.localId)).length
  return {
    roleId,
    live: list.filter((i) => i.state !== 'retired').length,
    floor,
    ceiling,
    busy,
    idle: active.length - busy,
    queued: runtime.pendingByRole.get(roleId)?.length ?? 0,
  }
}

function emitCapacity(runtime: RuntimeAgency, roleId: string): void {
  broadcastAgencyScaling({
    agencyInstanceId: runtime.instanceId,
    ...roleCapacity(runtime, roleId),
  })
}

function logLifecycle(runtime: RuntimeAgency, inst: AgentInstance, event: string): void {
  const pool = (runtime.instancesByRole.get(inst.roleId) ?? [])
    .map((i) => `${i.instanceId}:${i.state}`)
    .join(' ')
  console.log(`[orchestrator] lifecycle ${inst.instanceId} ${event} | pool: ${pool}`)
  emitCapacity(runtime, inst.roleId)
}

/** Routing decisions are otherwise invisible — a peer's self-reported instance id
 *  is the only signal, and it has proven unreliable when diagnosing fan-out. */
function logRouting(runtime: RuntimeAgency, from: string, to: string, outcome: string): void {
  const roleId = instanceIdPattern.exec(to)?.[1] ?? to
  const pool = (runtime.instancesByRole.get(roleId) ?? []).map((i) => {
    const status =
      i.state !== 'active' ? i.state : runtime.busySessions.has(i.localId) ? 'busy' : 'idle'
    return `${i.instanceId}:${status}`
  })
  const cap = roleCapacity(runtime, roleId)
  console.log(
    `[orchestrator] route ${from} -> "${to}" ${outcome} | pool: ${pool.join(' ') || '(none)'}` +
      ` | live ${cap.live}/${cap.ceiling} busy ${cap.busy} queued ${cap.queued}`,
  )
  emitCapacity(runtime, roleId)
}

const instanceIdPattern = /^(.+)-(\d+)$/

/** Check whether a flow from fromInstance/fromRole → toTarget is permitted.
 *  Checks four key combinations so instance-level, role-level, and mixed
 *  flow entries all resolve correctly.
 *  openMessaging on the target role bypasses the flow restriction for inbound
 *  messages — the target accepts messages from any sender. */
function isFlowAllowed(
  runtime: RuntimeAgency,
  fromInstanceId: string,
  fromRoleId: string,
  toTarget: string,
  toRoleId: string,
): boolean {
  if (runtime.allowedFlows.size === 0) return true
  if (runtime.roleSlots.get(toRoleId)?.openMessaging) return true
  return (
    runtime.allowedFlows.has(`${fromInstanceId}->${toTarget}`) ||
    runtime.allowedFlows.has(`${fromRoleId}->${toTarget}`) ||
    runtime.allowedFlows.has(`${fromInstanceId}->${toRoleId}`) ||
    runtime.allowedFlows.has(`${fromRoleId}->${toRoleId}`)
  )
}

/** Compute the list of peer IDs this instance is allowed to send_message to.
 *  Returns null when flows are empty (any-to-any). */
function computeAllowedPeerIds(
  fromInstanceId: string,
  fromRoleId: string,
  allInstanceIds: string[],
  allRoleIds: string[],
  allowedFlows: Set<string>,
): string[] | null {
  if (allowedFlows.size === 0) return null
  const permitted: string[] = []
  for (const target of [...allInstanceIds, ...allRoleIds]) {
    if (target === fromInstanceId || target === fromRoleId) continue
    const m = instanceIdPattern.exec(target)
    const targetRoleId = m ? m[1]! : target
    if (
      allowedFlows.has(`${fromInstanceId}->${target}`) ||
      allowedFlows.has(`${fromRoleId}->${target}`) ||
      allowedFlows.has(`${fromInstanceId}->${targetRoleId}`) ||
      allowedFlows.has(`${fromRoleId}->${targetRoleId}`)
    ) {
      permitted.push(target)
    }
  }
  return permitted
}

/** Claim an overflow slot without awaiting. The ceiling check and the mutation
 *  that makes the claim visible must happen in one synchronous run, or a batch
 *  of concurrent senders each reads the pre-claim count and collectively
 *  overshoots max. Returns null when the role is already at its ceiling. */
function reserveSlot(
  runtime: RuntimeAgency,
  roleId: string,
  opts: { elastic: boolean } = { elastic: true },
): AgentInstance | null {
  const { ceiling } = slotBounds(runtime.roleSlots.get(roleId))
  if (liveCount(runtime, roleId) >= ceiling) return null

  const nextIndex = (runtime.nextIndexByRole.get(roleId) ?? 0) + 1
  runtime.nextIndexByRole.set(roleId, nextIndex)
  const inst: AgentInstance = {
    localId: randomUUID(),
    roleId,
    instanceIndex: nextIndex,
    instanceId: `${roleId}-${nextIndex}`,
    elastic: opts.elastic,
    state: 'active',
  }

  // busySessions keeps idleInstance from routing here until startSession
  // completes; deliverToInstance re-adds it and manages the lifecycle from there.
  if (!runtime.instancesByRole.has(roleId)) runtime.instancesByRole.set(roleId, [])
  runtime.instancesByRole.get(roleId)!.push(inst)
  runtime.sessionToInstance.set(inst.localId, inst)
  sessionToRuntimeId.set(inst.localId, runtime.instanceId)
  runtime.busySessions.add(inst.localId)
  return inst
}

async function launchOverflow(
  runtime: RuntimeAgency,
  inst: AgentInstance,
  rolesById: Map<string, { name: string; harnessId: string | null; model: string | null; effort: string | null; systemPrompt: string }>,
  allInstanceIds: string[],
): Promise<AgentInstance> {
  const { roleId, instanceId, localId, instanceIndex: nextIndex } = inst
  const role = rolesById.get(roleId)!
  const restart = runtime.restartBaseByRole.get(roleId)!
  const bounds = slotBounds(runtime.roleSlots.get(roleId))

  const allRoleIds = [...runtime.roleSlots.keys()]
  const allowedPeerIds = computeAllowedPeerIds(
    instanceId, roleId, allInstanceIds, allRoleIds, runtime.allowedFlows,
  )
  const contextPreamble = buildContextPreamble({
    roleName: role.name,
    roleId,
    instanceIndex: nextIndex,
    floor: bounds.floor,
    ceiling: bounds.ceiling,
    instanceId,
    agencyName: runtime.agencyName,
    allInstanceIds,
    isEntry: false,
    allowedPeerIds,
  })

  const systemPromptAppend = `${contextPreamble}\n\n${role.systemPrompt}`
  runtime.restartParamsByInstance.set(localId, { ...restart, systemPromptAppend })

  try {
    await startSession(
      {
        localId,
        agentLocalId: localId,
        sessionLocalId: runtime.instanceId,
        projectPath: runtime.projectPath,
        ...(runtime.worktreePath ? { worktreePath: runtime.worktreePath } : {}),
        initialPrompt: inst.elastic
          ? `Agency "${runtime.agencyName}" overflow agent initialized. Await messages from peers.`
          : `Agency "${runtime.agencyName}" is restoring this role to its floor. Await messages from peers.`,
        systemPromptAppend,
        ...(restart.model ? { model: restart.model } : {}),
        harnessId: restart.harnessId,
        ...(restart.effort ? { effort: restart.effort as RoleEffort } : {}),
        agencyId: runtime.agencyId,
        agencyScope: runtime.agencyScope,
        roleId,
        roleInstanceIndex: nextIndex,
        roleName: role.name,
        agencyName: runtime.agencyName,
        isEntryPoint: false,
      },
      {
        mcpFactory: () => createOrchestratorMcp(runtime.projectPath, localId),
        onTerminalError: () => handleAgentFailure(
          runtime, roleId, localId,
          runtime.roleSlots.get(roleId)?.onFailure ?? 'continue',
        ),
      },
    )
  } catch (err) {
    // Roll back the reservation so the slot doesn't appear permanently occupied.
    const list = runtime.instancesByRole.get(roleId)
    if (list) {
      const idx = list.indexOf(inst)
      if (idx >= 0) list.splice(idx, 1)
    }
    runtime.sessionToInstance.delete(localId)
    sessionToRuntimeId.delete(localId)
    runtime.busySessions.delete(localId)
    throw err
  }

  // Release the hold — deliverToInstance will re-add and manage from here.
  runtime.busySessions.delete(localId)

  return inst
}

/** Spend one turn getting the instance to externalize its reasoning, then
 *  suspend it. Reasoning goes to the repo rather than to orchestrator memory:
 *  a summary held in RAM is invisible, unversioned, and reachable only by
 *  whoever holds the right instance id, whereas comments and commit bodies are
 *  readable by any later agent — or a human — and stay accurate as the tree
 *  moves on. Nothing about this instance's context survives in the
 *  orchestrator, by design. */
async function flushAndRetire(runtime: RuntimeAgency, inst: AgentInstance): Promise<void> {
  const flushPrompt = [
    'You have completed your task and are about to be suspended.',
    'Before you are: make sure anything a future developer needs is in the artifacts, not in your head.',
    'Non-obvious decisions, rejected alternatives, and caveats belong in code comments or the commit body —',
    'somewhere the next agent will find them by reading the tree, since your session context will not be available.',
    'Do not write a summary back to me; put it where it will be read. Reply DONE when the tree reflects your reasoning.',
  ].join(' ')

  try {
    if (getActiveSession(inst.localId)) {
      await sendInput(inst.localId, flushPrompt)
      await waitForNextIdle(inst.localId)
    }
  } catch {
    // A failed flush loses reasoning but must not strand the slot.
  }

  try {
    await interruptSession(inst.localId)
  } catch {
    // already gone
  }

  inst.state = 'retired'
  logLifecycle(runtime, inst, `retired (role now ${liveCount(runtime, inst.roleId)} live)`)
}

/** Bring a role back up to its floor after an instance retires or dies. Without
 *  this, `min` is only a starting count: a base instance lost under
 *  onFailure:'continue' leaves the role permanently short, and the shortfall is
 *  invisible because a dead session simply stops appearing as idle.
 *
 *  Restored instances are non-elastic — they occupy floor slots, so reclaiming
 *  them after one task would immediately re-trigger this and spin. */
function ensureFloor(runtime: RuntimeAgency, roleId: string): void {
  const { floor } = slotBounds(runtime.roleSlots.get(roleId))
  if (runtime.restoringFloor.has(roleId)) return

  const deficit = floor - liveCount(runtime, roleId)
  if (deficit <= 0) return

  runtime.restoringFloor.add(roleId)
  void (async () => {
    try {
      for (let i = 0; i < deficit; i++) {
        const inst = reserveSlot(runtime, roleId, { elastic: false })
        if (!inst) break
        const allInstanceIds = buildAllInstanceIds(runtime).filter((id) => id !== inst.instanceId)
        const rolesById = await buildRolesById(runtime)
        await launchOverflow(runtime, inst, rolesById, allInstanceIds)
        logLifecycle(runtime, inst, `floor-restored (role now ${liveCount(runtime, roleId)} live)`)
      }
    } catch (err) {
      console.error(`[orchestrator] floor restore failed for role "${roleId}":`, err)
    } finally {
      runtime.restoringFloor.delete(roleId)
      // A restored instance is idle capacity — anything queued should take it.
      drainPendingForRole(runtime, roleId)
    }
  })()
}

/** Role-addressed resolution: an idle instance wins, else a freshly reserved
 *  overflow slot. The idle check and the reservation run in one synchronous
 *  stretch, so a batch of concurrent senders can't each read the pre-claim
 *  count and collectively overshoot the ceiling. Null when the role is at its
 *  ceiling — the caller must queue. */
function resolveRoleTarget(
  runtime: RuntimeAgency,
  roleId: string,
  exceptLocalId?: string,
): AgentInstance | null {
  const idle = idleInstance(runtime, roleId, exceptLocalId)
  if (idle) return idle
  return reserveSlot(runtime, roleId)
}

/** Deliver content to an already-claimed target, spawning its session first
 *  when the claim was a reservation (elastic). Shared by routeMessage and the
 *  pending-queue drain so both go through the same idle → reserve → spawn path. */
async function deliverViaTarget(
  runtime: RuntimeAgency,
  target: AgentInstance,
  content: string,
): Promise<string> {
  if (target.elastic) {
    const allInstanceIds = buildAllInstanceIds(runtime).filter((id) => id !== target.instanceId)
    const rolesById = await buildRolesById(runtime)
    await launchOverflow(runtime, target, rolesById, allInstanceIds)
  }
  return deliverToInstance(runtime, target, content)
}

/** Dispatch the oldest queued message for a role. Woken on every release, so a
 *  queued entry must be able to spawn an overflow instance rather than wait for
 *  a base instance — otherwise a burst at the ceiling drains only when the
 *  floor happens to finish. */
function drainPendingForRole(runtime: RuntimeAgency, roleId: string): void {
  const queue = runtime.pendingByRole.get(roleId)
  if (!queue || queue.length === 0) return
  const next = queue.shift()!
  const target = resolveRoleTarget(runtime, roleId, next.fromSessionId)
  if (!target) {
    // Ceiling still occupied — put the entry back; its own timeout owns failure.
    queue.unshift(next)
    return
  }
  const senderId =
    runtime.sessionToInstance.get(next.fromSessionId)?.instanceId ?? next.fromSessionId
  logRouting(
    runtime,
    senderId,
    roleId,
    `-> ${target.instanceId} (drain, ${target.elastic ? 'overflow spawning' : 'idle'})`,
  )
  void deliverViaTarget(runtime, target, next.content).then(next.resolve).catch(next.reject)
}

async function deliverToInstance(
  runtime: RuntimeAgency,
  inst: AgentInstance,
  content: string,
): Promise<string> {
  runtime.busySessions.add(inst.localId)
  try {
    return await injectAndWait(runtime, inst, content)
  } finally {
    if (inst.elastic) {
      // Mark unroutable BEFORE releasing the busy flag. Releasing first left a
      // window the length of a model turn in which the instance read as idle
      // while mid-flush, and a concurrent drain could inject into it.
      inst.state = 'flushing'
      runtime.busySessions.delete(inst.localId)
      await flushAndRetire(runtime, inst)
    } else {
      runtime.busySessions.delete(inst.localId)
    }
    // Drain first: a queued message can take the freed slot directly, whereas a
    // floor restore has to spawn. Restoring first would hold the slot through a
    // cold start while work sits in the queue.
    drainPendingForRole(runtime, inst.roleId)
    ensureFloor(runtime, inst.roleId)
  }
}

async function injectAndWait(
  runtime: RuntimeAgency,
  inst: AgentInstance,
  content: string,
): Promise<string> {
  const toSessionId = inst.localId

  let target = getActiveSession(toSessionId)
  if (!target) {
    const persistedAgent = registry.getAgent(toSessionId)
    if (!persistedAgent?.sdkSessionId && !persistedAgent?.transcriptHistory) {
      return `Error: instance "${inst.instanceId}" has no resolvable session — it may not have initialised yet. Retry in a moment.`
    }
    const restart = runtime.restartParamsByInstance.get(toSessionId)
    if (!restart) {
      return `Error: instance "${inst.instanceId}" has no restart context in this agency.`
    }
    await startSession(
      {
        localId: toSessionId,
        agentLocalId: toSessionId,
        sessionLocalId: runtime.instanceId,
        projectPath: runtime.projectPath,
        ...(runtime.worktreePath ? { worktreePath: runtime.worktreePath } : {}),
        initialPrompt: persistedAgent.initialPrompt,
        resumeSdkSessionId: persistedAgent.sdkSessionId ?? undefined,
        systemPromptAppend: restart.systemPromptAppend,
        ...(restart.model ? { model: restart.model } : {}),
        harnessId: restart.harnessId,
        ...(restart.effort
          ? { effort: restart.effort as import('../shared/ipc-contract').RoleEffort }
          : {}),
        agencyId: runtime.agencyId,
        agencyScope: runtime.agencyScope,
        roleId: inst.roleId,
        roleInstanceIndex: inst.instanceIndex,
        roleName: persistedAgent.roleName ?? inst.roleId,
        agencyName: runtime.agencyName,
        isEntryPoint: persistedAgent.isEntryPoint,
      },
      {
        mcpFactory: () => createOrchestratorMcp(runtime.projectPath, toSessionId),
        inputPending: true,
      },
    )
    target = getActiveSession(toSessionId)!
  }

  const beforeCount = target.events.length

  try {
    await sendInput(toSessionId, content)
  } catch (err) {
    return `Error queuing message: ${err instanceof Error ? err.message : String(err)}`
  }

  let status: Awaited<ReturnType<typeof waitForNextIdle>>
  let timeoutTimer: NodeJS.Timeout | undefined
  try {
    status = await Promise.race([
      waitForNextIdle(toSessionId),
      new Promise<never>((_, reject) => {
        timeoutTimer = setTimeout(
          () => reject(new Error('send_message timeout')),
          SEND_MESSAGE_TIMEOUT_MS,
        )
      }),
    ])
  } catch (err) {
    if (err instanceof Error && err.message === 'send_message timeout') {
      return `Error: "${inst.instanceId}" did not reply within ${timeoutLabel()} — it may be stuck. The message was delivered; check that agent's session or retry.`
    }
    return `Error: target session "${inst.instanceId}" could not be awaited.`
  } finally {
    clearTimeout(timeoutTimer)
  }

  if (status !== 'idle') {
    return `Error: target session ended with status "${status}" before replying.`
  }

  const newEvents = target.events.slice(beforeCount)
  const replies: string[] = []
  for (const msg of newEvents) {
    const m = msg as unknown as { type?: string; message?: { content?: unknown } }
    if (m.type !== 'assistant') continue
    const inner = m.message?.content
    if (!Array.isArray(inner)) continue
    for (const block of inner) {
      if (
        block &&
        typeof block === 'object' &&
        (block as Record<string, unknown>)['type'] === 'text' &&
        typeof (block as Record<string, unknown>)['text'] === 'string'
      ) {
        replies.push((block as Record<string, unknown>)['text'] as string)
      }
    }
  }
  return replies.join('\n\n').trim() || '(peer replied without text content)'
}

async function routeMessage(
  fromSessionId: string,
  to: string,
  content: string,
): Promise<string> {
  const runtime = runtimeOfSession(fromSessionId)
  if (!runtime) return 'Error: sender is not part of an active agency.'
  if (registry.soloRole(runtime.instanceId)) return 'Error: team coordination is paused.'

  const fromInst = instanceOfSession(runtime, fromSessionId)
  if (!fromInst) return 'Error: sender has no instance mapping.'

  const fromRole = fromInst.roleId

  // Resolve the target: either an instance id ("developer-2") or a role id ("developer")
  const match = instanceIdPattern.exec(to)

  if (match) {
    // Direct targeting by instance id
    const targetRoleId = match[1]!
    const targetIndex = parseInt(match[2]!, 10)

    if (!isFlowAllowed(runtime, fromInst.instanceId, fromRole, to, targetRoleId)) {
      return `Error: "${fromInst.instanceId}" is not permitted to send_message to "${to}" in this agency.`
    }

    const list = runtime.instancesByRole.get(targetRoleId) ?? []
    const targetInst = list.find((i) => i.instanceIndex === targetIndex)
    if (!targetInst) {
      return `Error: no instance "${to}" found in this agency.`
    }

    if (targetInst.localId === fromSessionId) {
      return `Error: cannot send_message to yourself.`
    }

    if (wouldCycle(fromSessionId, targetInst.localId)) {
      return `Error: "${to}" is already waiting on your reply (directly or transitively). Calling send_message now would deadlock. Respond with plain text instead.`
    }

    // Injecting into a mid-turn instance would interleave two conversations and
    // race both callers' reply capture on the same idle transition.
    if (runtime.busySessions.has(targetInst.localId) || targetInst.state === 'flushing') {
      return `Error: instance "${to}" is currently handling another message. Retry shortly, or send to role "${targetRoleId}" to reach any idle instance.`
    }

    // injectAndWait would happily resume a retired session, but its view of the
    // tree is however old the suspension is — and its reasoning was flushed to
    // the repo precisely so a fresh agent can pick the work up by reading.
    if (targetInst.state === 'retired') {
      return `Error: instance "${to}" has been reclaimed and is no longer available. Its work is recorded in the repository — send to role "${targetRoleId}" and the agent will pick it up from there.`
    }

    logRouting(runtime, fromInst.instanceId, to, `-> ${targetInst.instanceId} (direct)`)
    addWait(fromSessionId, targetInst.localId)
    setAgentStatus(fromSessionId, 'blocked')
    try {
      return await deliverToInstance(runtime, targetInst, wrapMessage(fromInst.instanceId, content))
    } catch (err) {
      return `Error: ${err instanceof Error ? err.message : String(err)}`
    } finally {
      removeWait(fromSessionId, targetInst.localId)
      setAgentStatus(fromSessionId, 'running')
    }
  }

  // Role targeting — load-balance across instances of this role
  const toRole = to
  if (!isFlowAllowed(runtime, fromInst.instanceId, fromRole, toRole, toRole)) {
    return `Error: "${fromInst.instanceId}" is not permitted to send_message to "${toRole}" in this agency.`
  }

  if (!runtime.instancesByRole.has(toRole)) {
    return `Error: no role "${toRole}" in this agency.`
  }

  const findOrSpawnAndDeliver = async (): Promise<string> => {
    const target = resolveRoleTarget(runtime, toRole)
    if (target) {
      if (target.localId === fromSessionId) {
        return 'Error: cannot send_message to yourself.'
      }
      if (wouldCycle(fromSessionId, target.localId)) {
        return `Error: "${toRole}" is already waiting on your reply (directly or transitively). Calling send_message now would deadlock. Respond with plain text instead.`
      }
      logRouting(
        runtime,
        fromInst.instanceId,
        toRole,
        `-> ${target.instanceId} (${target.elastic ? 'overflow, spawning' : 'idle'})`,
      )
      addWait(fromSessionId, target.localId)
      try {
        return await deliverViaTarget(runtime, target, wrapMessage(fromInst.instanceId, content))
      } finally {
        removeWait(fromSessionId, target.localId)
      }
    }

    const cap = roleCapacity(runtime, toRole)

    // Backpressure. Queueing is the right answer for a burst that merely
    // outruns the ceiling, but past a full ceiling's worth of waiting work the
    // caller is dispatching into a role that cannot absorb it, and a silent
    // 15-minute block teaches it nothing. Refuse with the numbers so it can
    // decide — await outstanding replies, or split the work differently.
    if (cap.queued >= cap.ceiling) {
      logRouting(runtime, fromInst.instanceId, toRole, `-> REFUSED (queue full, depth ${cap.queued})`)
      return (
        `Error: role "${toRole}" is at capacity — ${cap.live}/${cap.ceiling} instances live, ` +
        `${cap.busy} busy, ${cap.queued} messages already queued. This message was NOT delivered. ` +
        `The role cannot grow past ${cap.ceiling}; wait for outstanding replies before sending more.`
      )
    }

    logRouting(
      runtime,
      fromInst.instanceId,
      toRole,
      `-> queued (depth ${cap.queued + 1}, no idle instance and role at ceiling)`,
    )

    // Enqueue — block until a slot opens, or time out so a stuck role can't
    // hold the caller forever. Entry identity decides who owns the resolution:
    // once drainPendingForRole shifts it out, the timeout is a no-op and
    // injectAndWait's own timeout takes over.
    return new Promise<string>((resolve, reject) => {
      if (!runtime.pendingByRole.has(toRole)) runtime.pendingByRole.set(toRole, [])
      const entry: PendingMessage = {
        fromSessionId,
        content: wrapMessage(fromInst.instanceId, content),
        resolve,
        reject,
      }
      runtime.pendingByRole.get(toRole)!.push(entry)
      setTimeout(() => {
        const queue = runtime.pendingByRole.get(toRole)
        const idx = queue?.indexOf(entry) ?? -1
        if (idx >= 0) {
          queue!.splice(idx, 1)
          resolve(`Error: no "${toRole}" instance became available within ${timeoutLabel()}. The message was NOT delivered; retry later.`)
        }
      }, SEND_MESSAGE_TIMEOUT_MS)
    })
  }

  setAgentStatus(fromSessionId, 'blocked')
  try {
    return await findOrSpawnAndDeliver()
  } catch (err) {
    return `Error: ${err instanceof Error ? err.message : String(err)}`
  } finally {
    setAgentStatus(fromSessionId, 'running')
  }
}

/** Live scaling state appended to every reply. The preamble can only state the
 *  role's fixed bounds, so this is the sender's one channel for what the pool is
 *  actually doing — without it a caller cannot tell a queued burst from a
 *  parallel one, which is exactly the ambiguity that made fan-out look broken. */
function capacityFooter(sessionId: string, to: string): string {
  const runtime = runtimeOfSession(sessionId)
  if (!runtime) return ''
  const roleId = instanceIdPattern.exec(to)?.[1] ?? to
  if (!runtime.instancesByRole.has(roleId)) return ''
  const cap = roleCapacity(runtime, roleId)
  return (
    `\n\n[capacity] ${roleId}: ${cap.live}/${cap.ceiling} live (floor ${cap.floor}), ` +
    `${cap.busy} busy, ${cap.idle} idle, ${cap.queued} queued`
  )
}

function wrapMessage(fromInstanceId: string, content: string): string {
  return [
    `[message from peer "${fromInstanceId}"]`,
    '',
    content,
    '',
    `[end message]`,
    '',
    `Respond to "${fromInstanceId}" with plain text. Your reply is captured automatically and returned as their send_message tool_result — DO NOT call send_message back to "${fromInstanceId}" (that would deadlock). If you need a different peer, call send_message to that peer normally.`,
  ].join('\n')
}

function buildAllInstanceIds(runtime: RuntimeAgency): string[] {
  const ids: string[] = []
  for (const instances of runtime.instancesByRole.values()) {
    for (const inst of instances) ids.push(inst.instanceId)
  }
  return ids
}

async function buildRolesById(
  runtime: RuntimeAgency,
): Promise<Map<string, { name: string; harnessId: string | null; model: string | null; effort: string | null; systemPrompt: string }>> {
  const allRoles = await listRoles(runtime.projectPath)
  return new Map(allRoles.map((r) => [r.id, r]))
}

function buildContextPreamble(opts: {
  roleName: string
  roleId: string
  instanceIndex: number
  floor: number
  ceiling: number
  instanceId: string
  agencyName: string
  allInstanceIds: string[]
  isEntry: boolean
  /** null = any-to-any; [] = no outbound peers permitted */
  allowedPeerIds: string[] | null
}): string {
  const {
    roleName, roleId, instanceIndex, floor, ceiling, instanceId,
    agencyName, allInstanceIds, isEntry, allowedPeerIds,
  } = opts
  // The preamble is baked into the system prompt at spawn time and cannot be
  // rewritten as the pool scales, so it states the role's fixed bounds rather
  // than a live population that would be stale by the first retirement. Live
  // numbers reach the agent through the capacity footer on send_message.
  const instanceNote =
    ceiling > 1
      ? floor === ceiling
        ? `, instance ${instanceIndex} of ${ceiling}`
        : `, instance ${instanceIndex}; role "${roleId}" keeps ${floor} warm and may grow to ${ceiling}`
      : ''
  const peerRestrictionLines: string[] =
    allowedPeerIds === null
      ? []
      : allowedPeerIds.length > 0
        ? ['', `Flow-restricted: you may only send_message to — ${allowedPeerIds.join(', ')}.`]
        : ['', `Flow-restricted: you have no permitted outbound peers — do not call send_message.`]
  return [
    `You are the "${roleName}" (role: "${roleId}"${instanceNote}, id: "${instanceId}") in agency "${agencyName}".`,
    `Agency members at launch: ${allInstanceIds.join(', ')}. Elastic roles spawn and retire`,
    `instances as load changes, so this list ages — address a role id, not an instance id,`,
    `unless you specifically need the agent that handled an earlier message.`,
    ``,
    `Addressing peers via the AgentKeeper send_message tools (Claude Code names the singular tool mcp__agentkeeper__send_message):`,
    `- By instance id (e.g. "developer-2"): direct delivery to that specific instance.`,
    `- By role id (e.g. "developer"): load-balanced delivery — routes to an idle instance of`,
    `  that role, or spawns a NEW overflow instance if all are busy. Use role-id addressing`,
    `  whenever you want to fan out work in parallel or delegate to a peer of the same role.`,
    `  Overflow instances are temporary: they suspend after completing one task, and the next`,
    `  overflow gets a fresh id — so seeing many ids over a run does NOT mean many ran at once.`,
    `  A role never exceeds its ceiling; messages beyond it queue until a slot frees.`,
    `- Every reply carries a [capacity] line — live/ceiling instances, how many are busy, and`,
    `  the queue depth for that role. Use it to size your next batch instead of guessing.`,
    ...peerRestrictionLines,
    ``,
    `Communication protocol:`,
    `- send_message BLOCKS until the peer replies; their response becomes your tool_result.`,
    `- To run INDEPENDENT sub-tasks in PARALLEL, call send_messages (plural) ONCE with the`,
    `  full batch — e.g. send_messages(messages: [{to: "developer", content: "task A"},`,
    `  {to: "developer", content: "task B"}]). The orchestrator delivers all of them`,
    `  concurrently (load-balancing role-addressed entries across idle instances and`,
    `  spawning overflow instances as needed) and returns every reply in one tool_result.`,
    `  Do NOT simulate parallelism with sequential send_message calls.`,
    `- Use singular send_message only when the next task depends on the previous reply.`,
    `- Peer delegation goes ONLY through send_message / send_messages. NEVER use the`,
    `  built-in Agent/Task tool to fan work out — subagents are not agency members,`,
    `  bypass the orchestrator, and leave your actual peers idle.`,
    `- When another peer addresses YOU via send_message, you'll receive a user turn wrapped`,
    `  in "[message from peer X]" markers. Your plain-text reply is automatically captured`,
    `  and returned to them — DO NOT call send_message back to the peer that addressed you.`,
    `  That would deadlock both of you.`,
    `- If replying to peer X requires input from peer Z, you CAN call send_message(Z) first,`,
    `  then use Z's answer when composing your plain-text reply to X.`,
    ``,
    `Project commands: call list_project_actions and run_project_action("check") to build, test,`,
    `and verify instead of guessing commands; use "setup" and "dev" the same way when defined.`,
    ``,
    `Collaborate — don't try to do every role's job yourself.`,
    isEntry
      ? `You are an entry point — you receive the initial task from the user.`
      : `You will receive tasks from peer agents via send_message. Stand by until addressed.`,
  ].join('\n')
}

const planStepSchema = z.array(
  z.object({
    id: z.string().optional(),
    title: z.string(),
    summary: z.string().optional(),
    instructions: z.string().optional(),
    filesInScope: z.array(z.string()).optional(),
    model: z.string().describe('"claude-haiku-4-5" for reads/audits, "claude-sonnet-4-5" for implementation, "claude-opus-4-5" for complex architecture'),
    estimatedMinutes: z.number(),
    agent: z.string().describe('"explorer" | "main" | "qa" | "doc"'),
    parallel: z.boolean(),
    status: z.enum(['pending', 'running', 'complete', 'failed', 'skipped', 'replanning']).optional(),
  }),
)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildPlanTools(projectPath: string, sessionId?: string): SdkMcpToolDefinition<any>[] {
  return [
    tool(
      'create_plan',
      'Create a structured implementation plan stored in SQLite. Returns an id (UUID) that must be used with update_plan. Do NOT call this if a plan already exists for this task — use update_plan instead.',
      {
        title: z.string(),
        planRef: z.string().describe('Short plan identifier, e.g. "PL-42" or "auth-revamp".'),
        prompt: z.string().optional().describe('Original task description or user request'),
        estimatedMinutes: z.number().describe('Sum of all step estimatedMinutes'),
        steps: planStepSchema,
      },
      async ({ title, planRef, prompt, estimatedMinutes, steps }) => {
        try {
          const plan = await createPlan(projectPath, {
            title,
            planRef,
            workItem: sessionId ? registry.getSession(sessionId)?.workItem ?? null : null,
            prompt,
            estimatedMinutes,
            steps: steps.map((s) => ({ ...s, id: s.id ?? '', status: s.status ?? 'pending' })),
            status: 'planned',
            sessionIds: [],
          })
          if (sessionId) {
            linkSessionToPlan(plan.id, resolveCaller(sessionId).sessionLocalId)
            plan.sessionIds = [resolveCaller(sessionId).sessionLocalId]
          }
          if (sessionId) {
            registry.updateSession(sessionId, {
              planState: plan.steps.map((s) => ({
                id: s.id,
                content: s.title,
                status: 'pending' as const,
              })),
            })
          }
          return { content: [{ type: 'text', text: JSON.stringify(plan) }] }
        } catch (err) {
          return { content: [{ type: 'text', text: `Error: ${err instanceof Error ? err.message : String(err)}` }] }
        }
      },
    ),
    tool(
      'update_plan',
      'Update an existing plan\'s status, steps, or session associations. Use id (UUID) returned by create_plan. The deprecated filename param is accepted as a fallback for legacy prompts.',
      {
        id: z.string().optional().describe('Plan UUID returned by create_plan. Preferred over filename.'),
        filename: z.string().optional().describe('[Deprecated] Plan filename, e.g. "EJP-45-plan.json". Used only when id is absent.'),
        status: z.enum(['planned', 'drafting', 'running', 'complete']).optional(),
        estimatedMinutes: z.number().optional(),
        steps: planStepSchema.optional(),
        sessionIds: z.array(z.string()).optional(),
        stepId: z.string().optional().describe('UUID of a single step to update atomically. Provide together with stepPatch.'),
        stepPatch: z.object({
          status: z.enum(['pending', 'running', 'complete', 'failed', 'skipped', 'replanning']).optional(),
          startedAt: z.number().nullable().optional(),
          completedAt: z.number().nullable().optional(),
          failedAt: z.number().nullable().optional(),
          actualMinutes: z.number().nullable().optional(),
        }).optional().describe('Fields to update on a single step when stepId is provided.'),
      },
      async ({ id: planId, filename, steps, stepId, stepPatch, ...rest }) => {
        try {
          let resolvedId = planId

          if (!resolvedId && filename) {
            const planRef = filename.replace(/-plan\.json$/, '')
            const found = await getPlanByRef(projectPath, planRef)
            resolvedId = found?.id
          }

          if (!resolvedId) {
            const label = planId ?? filename ?? '(none)'
            return { content: [{ type: 'text', text: `Error: plan "${label}" not found.` }] }
          }

          const patch = {
            ...rest,
            ...(steps !== undefined
              ? { steps: steps.map((s) => ({ ...s, id: s.id ?? '', status: s.status ?? 'pending' as const })) }
              : {}),
            ...(stepId !== undefined ? { stepId } : {}),
            ...(stepPatch !== undefined ? { stepPatch } : {}),
          }
          const updated = await updatePlan(projectPath, resolvedId, patch)
          if (!updated) return { content: [{ type: 'text', text: `Error: plan "${resolvedId}" not found.` }] }
          return { content: [{ type: 'text', text: JSON.stringify(updated) }] }
        } catch (err) {
          return { content: [{ type: 'text', text: `Error: ${err instanceof Error ? err.message : String(err)}` }] }
        }
      },
    ),
    ...(sessionId ? buildJobTools(sessionId) : []),
    ...(sessionId ? buildActionTools(projectPath, sessionId) : []),
    // Empty unless a connected client has the browser and lets agents use it.
    ...(sessionId ? browserAgentTools(sessionId) : []),
  ]
}

const AGENT_OUTPUT_CHARS = 12_000

function describeRun(run: ActionRun): string {
  const seconds = run.endedAt ? Math.round((run.endedAt - run.startedAt) / 1000) : null
  const head = run.status === 'ready'
    ? `${run.actionId}: server ready at ${run.url}`
    : run.status === 'running'
      ? `${run.actionId}: still running${run.url ? ` at ${run.url}` : ' (no port configured, or the port did not open in time)'}`
      : `${run.actionId}: ${run.status}${run.exitCode !== null ? ` (exit ${run.exitCode})` : ''}${seconds !== null ? ` after ${seconds}s` : ''}`
  const plain = stripAnsi(run.outputTail)
  const output = plain.length > AGENT_OUTPUT_CHARS
    ? `[…truncated]\n${plain.slice(-AGENT_OUTPUT_CHARS)}`
    : plain
  return `${head}\n--- output ---\n${output || '(no output)'}`
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildActionTools(projectPath: string, callerId: string): SdkMcpToolDefinition<any>[] {
  const untrusted = 'The project actions in .agentkeeper/project.json have not been approved by the user (or changed since). ' + // i18n-ignore: model-facing
    'The user must review and trust them in AgentKeeper before they can run; a prompt has been shown. Tell the user, and do not try to run the commands another way.' // i18n-ignore: model-facing
  return [
    tool(
      'list_project_actions',
      'List the commands this project defines in .agentkeeper/project.json (setup, dev, check, cleanup, and custom ones) and the last result of each in your worktree. Prefer these over guessing build, test, or server commands.',
      {},
      async () => {
        try {
          const config = await loadProjectConfig(projectPath)
          if (!config.actions.length) return textResult('This project defines no actions (.agentkeeper/project.json is missing or empty).')
          const caller = resolveCaller(callerId)
          const runs = caller.cwd ? await listActionRuns({ worktreePath: path.resolve(caller.cwd), limit: 100 }) : []
          const trust = trustStateOf(config)
          const lines = config.actions.map((a) => {
            const last = runs.find((r) => r.actionId === a.id)
            const lastText = last ? ` — run ${last.id}, revision ${last.revision ?? 'unknown'}${last.historical ? ' (historical)' : ''} — last: ${last.status}${last.exitCode !== null ? ` (exit ${last.exitCode})` : ''}${last.url ? ` ${last.url}` : ''}` : ''
            return `- ${a.id} [${a.kind}${a.port ? `, port ${a.port}+offset` : ''}]: ${a.command}${lastText}`
          })
          return textResult([
            trust === 'trusted' ? 'Trusted by the user; run with run_project_action.' : untrusted,
            ...lines,
            ...(config.issues.length ? [`Config errors (those actions are unavailable): ${config.issues.map((i) => `${i.file}:${i.path} ${i.message}`).join('; ')}`] : []),
          ].join('\n'))
        } catch (err) {
          return errorResult(err)
        }
      },
    ),
    tool(
      'run_project_action',
      'Run a project action (from list_project_actions) in your worktree. Tasks return their exit code and output when they finish; servers return their URL once the port accepts connections and keep running. Use `check` to verify your work instead of guessing build or test commands.',
      { id: z.string().min(1).describe('Action id, e.g. "check", "setup", "dev".') },
      async ({ id }) => {
        try {
          const caller = resolveCaller(callerId)
          if (!caller.cwd) return textResult('Error: this session has no working directory.')
          const worktreePath = path.resolve(caller.cwd)
          let action: ResolvedProjectAction
          try {
            action = (await requireTrustedAction(projectPath, id)).action
          } catch (err) {
            if (err instanceof TrustRequiredError) {
              publishNotice({ projectPath, worktreePath, kind: 'trust-required', actionId: id })
              return { ...textResult(`Error: ${untrusted}`), isError: true }
            }
            throw err
          }
          const denied = await authorizeAgentAction(caller, action, await resolveActionCwd(worktreePath, action.cwd))
          if (denied) return { ...textResult(`Error: ${denied}`), isError: true }
          const run = await runAction({
            projectPath,
            worktreePath,
            actionId: id,
            trigger: 'agent',
            agentLocalId: caller.agentLocalId,
          })
          return textResult(describeRun(run))
        } catch (err) {
          return errorResult(err)
        }
      },
    ),
  ]
}

function textResult(text: string) {
  return { content: [{ type: 'text' as const, text }] }
}

function errorResult(err: unknown) {
  return textResult(`Error: ${err instanceof Error ? err.message : String(err)}`)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildJobTools(callerId: string): SdkMcpToolDefinition<any>[] {
  return [
    tool(
      'get_plan',
      'Read the plan (task) this session is working on: its brief, steps with stepIds, and every job linked to it with their latest progress. Call this before starting work on a plan and whenever you need to re-check scope.',
      {
        id: z.string().optional().describe('Plan UUID. Omit to use the plan linked to this session.'),
      },
      async ({ id }) => {
        try {
          return textResult(await describePlanForAgent(resolveCaller(callerId), id))
        } catch (err) {
          return errorResult(err)
        }
      },
    ),
    tool(
      'report_progress',
      'Report your progress to the user and the other jobs on this plan. Call with state "working" when you start a step and at meaningful milestones (a report older than 10 minutes shows as stale), "blocked" when you need a human or another job, and "done" when your assignment is finished. Passing stepId also updates that plan step\'s status.',
      {
        state: z.enum(['working', 'blocked', 'done']),
        note: z.string().min(1).describe('One sentence: what you did or what is blocking you.'),
        stepId: z.string().optional().describe('Plan step this report is about (from get_plan).'),
      },
      async ({ state, note, stepId }) => {
        try {
          const report = await recordProgress(resolveCaller(callerId), { state, note, ...(stepId ? { stepId } : {}) })
          return textResult(`Recorded ${report.state} at ${report.createdAt}.`)
        } catch (err) {
          return errorResult(err)
        }
      },
    ),
    tool(
      'review_push',
      'Required before every git push. Reviews the commits on your current branch (since its merge-base with the default branch) and returns APPROVED with a receipt for that exact HEAD, or CHANGES REQUESTED with findings. Commit everything first. Push only an approved HEAD; any new commit needs a new review.',
      {},
      async () => {
        try {
          return textResult(formatReview(await reviewPush(resolveCaller(callerId))))
        } catch (err) {
          return errorResult(err)
        }
      },
    ),
  ]
}
async function eligibleTargets(parent: NonNullable<ReturnType<typeof registry.getSession>>) {
  const inbound = inboundAssignment(parent.localId)
  if (accessCeiling() || !canLead(parent.localId)) return []
  const harness = parent.harnessId ?? getHarness().id
  if (harness === 'stub' ? process.env.AGENTKEEPER_STUB_HARNESS !== '1' || parent.permissionMode !== 'bypassPermissions'
    : !await unrestrictedDelegation(harness, parent.permissionMode)) return []
  const targets = await remoteTargets()
  return targets.filter(target => !inbound?.route.includes(target.peer.peerId))
}

async function dispatchLinked(
  parent: NonNullable<ReturnType<typeof registry.getSession>>,
  request: ManagedAssignmentRequest, id: string, workerSessionId: string,
  previous: RemoteOutbound | undefined, authorized: () => unknown,
) {
  const linkId = previous?.linkId ?? request.destination?.linkId
  const projectId = previous?.dispatch.projectId ?? request.destination?.projectId
  const target = (await eligibleTargets(parent)).find(t => t.linkId === linkId)
  if (!target || !projectId || !target.projects.some(p => p.id === projectId)) {
    throw new Error('No authorized linked target for this project and permission mode.') // i18n-ignore: MCP result
  }
  if (request.balance) {
    const source = recentProjectsStore.list().find(item => item.path === parent.projectPath)
    const identity = source && repositoryId(source)
    const matches = target.projects.filter(item => item.repositoryId === identity)
    if (!identity || matches.length !== 1 || matches[0]?.id !== projectId) {
      throw new Error('The repository match changed before dispatch.') // i18n-ignore: MCP result
    }
  }
  const inbound = inboundAssignment(parent.localId)
  const route = [...(inbound?.route ?? []), target.sourceId]
  const allowDelegation = previous?.dispatch.allowDelegation ?? request.allowDelegation ?? false
  if (target.policy && ((!target.policy.delegate && allowDelegation) ||
      (!target.policy.shared && (previous?.dispatch.isolation ?? request.isolation) === 'shared'))) {
    throw new Error('The destination grant does not allow this isolation or delegation choice.') // i18n-ignore: MCP result
  }
  if (allowDelegation && route.length >= 2) throw new Error('Delegation depth exceeded.') // i18n-ignore: MCP result
  const harnessId = previous?.dispatch.harnessId ?? request.harnessId ?? parent.harnessId ?? getHarness().id
  const model = previous?.dispatch.model ?? request.model
  if (request.baseRef || isGeneralProject(parent.projectPath)) {
    throw new Error('Linked workers require a Git project and use the parent HEAD.') // i18n-ignore: MCP result
  }
  const checkout = parent.worktreePath ?? parent.projectPath
  const revision = previous?.dispatch.revision ?? await worktreeHead(checkout)
  const wanted = () => !!authorized() && getAssignment(id)?.status === 'queued'
  // A shared checkout stays at its own HEAD, so only a new worktree can use
  // commits the destination lacks.
  if (!previous && request.isolation === 'worktree') await shareRevision(target.linkId, { id, projectId }, checkout, revision, wanted)
  if (!wanted()) throw new Error(t('errors.orchestrator.assignmentCanceledBeforeDispatch'))
  await startRemoteAssignment({
    linkId: target.linkId, peer: target.peer, projectPath: parent.projectPath,
    dispatch: {
      id, parentSessionId: parent.localId, workerSessionId, followUp: !!previous,
      ...(previous && { attemptId: randomUUID() }),
      title: request.title, assignment: request.assignment, projectId, revision, harnessId, model,
      permissionMode: harnessId === parent.harnessId ? parent.permissionMode ?? null : null,
      isolation: previous?.dispatch.isolation ?? request.isolation, allowDelegation, route,
    },
  })
}

export interface ManagedAssignmentRequest {
  balance?: boolean
  destination?: { linkId: string; projectId: string }
  allowDelegation?: boolean
  key: string
  title: string
  assignment: string
  sessionId?: string
  harnessId?: 'claude-code' | 'codex' | 'opencode'
  model?: string
  isolation: 'shared' | 'worktree'
  baseRef?: string
}
const assignmentView = (entry: ReturnType<typeof listAssignments>[number]) => {
  const remote = remoteAssignment(entry.id)
  if (remote) return {
    id: entry.id, sessionId: entry.workerSessionId, title: remote.dispatch.title,
    harnessId: remote.dispatch.harnessId, machine: remote.peer.host, linkId: remote.linkId,
    status: entry.status, result: entry.result, code: returnedCode(entry.id),
  }
  const worker = registry.getSession(entry.workerSessionId)
  return {
    id: entry.id, sessionId: entry.workerSessionId, title: worker?.title,
    harnessId: worker?.harnessId, worktreePath: worker?.worktreePath,
    status: entry.status, result: entry.result,
  }
}

/** Shared managed dispatch for chat tools and user-started workflows. */
export async function dispatchSessionAssignments(parentId: string, assignments: ManagedAssignmentRequest[], authorized: () => boolean = () => true) {
  const parent = registry.getSession(parentId)
  if (!settingsStore.get().sessionOrchestrationEnabled || !parent || !canLead(parentId) || parent.parentSessionId || parent.agencyId || parent.agencyName || !authorized()) throw new Error(t('errors.workflows.executorUnavailable', { step: 'agent' }))
  const parentSession = () => authorized() && registry.getSession(parentId)
  const auto = assignments.some(item => item.balance)
  const project = auto && recentProjectsStore.list().find(item => item.path === parent.projectPath)
  const repository = project ? repositoryId(project) : undefined
  const candidates = repository ? await eligibleTargets(parent) : []
  const reserved = new Map<string, number>()
  const results = await Promise.all(assignments.map(async request => {
    const { key, title, assignment, sessionId, harnessId, model, isolation, baseRef } = request
    // Stable across a retry. Scope the dispatch key to its originating chat.
    const hash = createHash('sha256').update(parent.localId).update('\0').update(key).digest('hex')
    const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
    const existing = getAssignment(id)
    if (existing && existing.status !== 'not_started') return { ...assignmentView(existing), reused: true }
    const previous = sessionId ? listAssignments(parentId).filter(a => a.workerSessionId === sessionId && a.status !== 'not_started')
      .map(a => remoteAssignment(a.id)).find(Boolean) : undefined
    const retry = existing && remoteAssignment(existing.id)
    if (request.balance) {
      if (request.sessionId || request.destination || request.isolation !== 'worktree' || request.baseRef) {
        return { key, status: 'rejected', result: 'Balancing requires a new worktree assignment without a fixed destination or base.' }
      }
      const destination = retry ? { linkId: retry.linkId, projectId: retry.dispatch.projectId }
        : chooseWorker(candidates, reserved, repository, harnessId ?? parent.harnessId ?? getHarness().id, model, request.allowDelegation)
      if (!destination) return { key, status: 'rejected', result: 'No available worker with a unique matching repository and compatible grant.' }
      request = { ...request, destination }
    }
    if (retry && (retry.linkId !== (previous?.linkId ?? request.destination?.linkId) ||
        retry.dispatch.projectId !== (previous?.dispatch.projectId ?? request.destination?.projectId) ||
        retry.dispatch.followUp !== !!previous || (previous && sessionId !== retry.dispatch.workerSessionId))) {
      return { key, status: 'rejected', result: 'Retry with the original destination or use a new key.' }
    }
    const remote = !!previous || !!request.destination
    if (sessionId && (request.destination || request.allowDelegation) || !remote && (request.allowDelegation || inboundAssignment(parentId))) {
      return { key, status: 'rejected', result: 'Use an explicit linked destination on a new assignment. Follow-ups retain the original grant.' }
    }
    if (sessionId && !previous && registry.getSession(sessionId)?.parentSessionId !== parent.localId) {
      return { key, status: 'rejected', result: 'Choose a worker launched from this chat.' }
    }
    const pending = listAssignments(parent.localId).filter((entry) => entry.status === 'queued' || entry.status === 'running')
    if (pending.length >= 4) return { key, status: 'rejected', result: 'Four assignments are already in flight. Collect results before dispatching more.' }

    if (sessionId && (harnessId || model || isolation !== 'shared' || baseRef)) return { key, status: 'rejected', result: 'Follow-ups retain the worker target and workspace.' }
    const workerId = sessionId ?? randomUUID()
    if (existing) requeueUnstartedAssignment(id, workerId)
    else queueAssignment(id, parent.localId, workerId)
    let sent = false
    const brief = `AgentKeeper assignment ${id} from the parent chat.\n\n${assignment}\n\nBefore ending this turn, call the AgentKeeper report_assignment tool with ID ${id}, an outcome of completed or blocked, and a concise result with evidence. Then give your usual reply in this chat.`
    try {
      if (remote) {
        await dispatchLinked(parent, request, id, workerId, previous, parentSession)
        return assignmentView(getAssignment(id)!)
      }
      const targetHarness = harnessId ?? (sessionId ? registry.getSession(sessionId)?.harnessId : parent.harnessId) ?? getHarness().id
      if (targetHarness !== parent.harnessId && !(await unrestrictedDelegation(parent.harnessId ?? undefined, parent.permissionMode))) {
        throw new Error(t('errors.orchestrator.restrictedDelegationTarget'))
      }
      if (model) {
        const available = await getAvailableModels(targetHarness)
        if (available.status !== 'ready' || !available.models.some(entry => entry.value === model)) throw new Error(t('errors.orchestrator.delegationModelUnavailable'))
      }
      if (!parentSession() || getAssignment(id)?.status !== 'queued') throw new Error(t('errors.orchestrator.assignmentCanceledBeforeDispatch'))
      if (sessionId) {
        const worker = registry.getSession(sessionId)
        if (!(await unrestrictedDelegation(parent.harnessId ?? undefined, parent.permissionMode)) && worker?.permissionMode !== parent.permissionMode) throw new Error(t('errors.orchestrator.workerPermissionsDiffer'))
        if (!parentSession() || getAssignment(id)?.status !== 'queued') throw new Error(t('errors.orchestrator.assignmentCanceledBeforeDispatch'))
        sent = true
        try {
          await sendInput(workerId, brief, undefined, { inputUuid: id })
        } finally {
          if (!parentSession() || getAssignment(id)?.status === 'interrupted') {
            await interruptSession(workerId)
            if (listQueued(workerId).some(message => message.id === id)) await removeQueued(id)
            updateAssignment(id, workerId, 'interrupted', 'Assignment canceled during dispatch.')
          }
        }
      } else {
        let worktreePath = parent.worktreePath ?? undefined
        if (isolation === 'worktree') {
          if (isGeneralProject(parent.projectPath)) throw new Error(t('errors.orchestrator.worktreeIsolationRequiresGit'))
          const wt = await createWorktree(parent.projectPath, { baseRef: baseRef ?? await worktreeHead(parent.worktreePath ?? parent.projectPath), branchRequest: `agentkeeper/delegate-${workerId.slice(0, 8)}`, createdBySession: parent.localId,
            // The agent names this ref, and setup runs whatever the ref contains.
            skipSetup: !!baseRef && modeAccess(parent.harnessId ?? getHarness().id, parent.permissionMode) !== 'full' })
          worktreePath = wt.path
          setWorktreeOwner(wt.path, workerId)
        }
        if (!parentSession() || getAssignment(id)?.status !== 'queued') throw new Error(t('errors.orchestrator.assignmentCanceledBeforeDispatch'))
        await startSession({
          localId: workerId,
          projectPath: parent.projectPath,
          worktreePath,
          initialPrompt: brief,
          harnessId: targetHarness,
          model: model ?? (targetHarness === parent.harnessId ? parent.model ?? undefined : undefined),
          effort: targetHarness === parent.harnessId ? parent.effort ?? undefined : undefined,
          permissionMode: targetHarness === parent.harnessId ? parent.permissionMode ?? undefined : undefined,
          responseLanguage: parent.responseLanguage ?? undefined,
        }, { parentSessionId: parent.localId, title, inputUuid: id })
        if (!parentSession() || getAssignment(id)?.status === 'interrupted') {
          await interruptSession(workerId)
          updateAssignment(id, workerId, 'interrupted', 'Assignment canceled during launch.')
        }
      }
    } catch (error) {
      // Decided now, not on retry: a worker chat deleted later must not make
      // work that ran look like it never started.
      if (remote && remoteAssignment(id)?.dispatch.workerSessionId === workerId) return assignmentView(getAssignment(id)!)
      const started = sessionId ? sent : !!registry.getSession(workerId)
      updateAssignment(id, workerId, started ? 'failed' : 'not_started', error instanceof Error ? error.message : String(error))
    }
    return assignmentView(getAssignment(id)!)
  }))
  return results
}

export function createProjectMcp(
  projectPath: string | null,
  callerId: string,
): ReturnType<typeof createSdkMcpServer> {
  const tools = isGeneralProject(projectPath) ? [] : buildPlanTools(projectPath, callerId)
  const allowed = () => {
    const active = getActiveSession(callerId)
    if (!active || active.interrupted || active.mcpServer !== server || active.sessionLocalId !== callerId) return
    const notes = readContext(callerId, 'notes')
    return notes?.search ? notes : undefined
  }
  const denied = { content: [{ type: 'text' as const, text: 'Session context is unavailable.' }], isError: true }
  const currentCaller = () => {
    const active = getActiveSession(callerId)
    return active && !active.interrupted && active.mcpServer === server && active.sessionLocalId === callerId ? active : null
  }
  const parentSession = () => {
    const session = registry.getSession(callerId)
    return settingsStore.get().sessionOrchestrationEnabled && currentCaller() && session && canLead(callerId) && !session.agencyId && !session.agencyName && !session.parentSessionId ? session : null
  }
  const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] })
  tools.push(tool('session_context', 'Read current AgentKeeper session identity, workspace, reply language, and delegation availability. No session ID argument is needed: the caller is bound by the server.', {}, async () => {
    if (!currentCaller()) return denied
    const session = registry.getSession(callerId)
    if (!session) return denied
    return json({ sessionId: callerId, agentId: callerId, harness: session.harnessId,
      projectPath: session.projectPath, worktreePath: session.worktreePath,
      responseLanguage: session.responseLanguage, parentSessionId: session.parentSessionId,
      canAssignSessions: !!parentSession() })
  }))


  if (registry.getSession(callerId)?.parentSessionId || inboundAssignment(callerId)) {
    tools.push(tool(
      'report_assignment',
      'Report the outcome of the specific AgentKeeper assignment delivered in this turn. Include evidence or the blocker.',
      { id: z.string().uuid(), outcome: z.enum(['completed', 'blocked']), result: z.string().trim().min(1).max(6000) },
      async ({ id, outcome, result }) => {
        const caller = currentCaller()
        if (caller?.turnMessage?.uuid !== id || !(updateAssignment(id, callerId, outcome, result) || updateInboundAssignment(id, callerId, outcome, result))) {
          return errorResult('This turn has no matching open assignment. Continue the conversation normally.')
        }
        return json({ id, status: outcome })
      },
    ))
  }
  if (!registry.getSession(callerId)?.parentSessionId && canLead(callerId) && settingsStore.get().sessionOrchestrationEnabled) {
    tools.push(tool('delegation_capabilities', 'Discover available delegation harnesses and models before choosing another target. Linked destinations require an execution grant. Use the returned linkId and project id. Model lists on peers reflect their cache.', {}, async () => {
      if (!parentSession()) return denied
      const parent = parentSession()!
      const harnesses = parent.harnessId === 'stub' ? ['stub'] : ['claude-code', 'codex', 'opencode']
      const local = inboundAssignment(callerId) ? [] : await Promise.all(harnesses.map(id => getAvailableModels(id)))
      return json({ local, destinations: await eligibleTargets(parent) })
    }))
    tools.push(tool('cancel_assignments', 'Stop unnecessary delegated work owned by this chat. Completed results are preserved.', { ids: z.array(z.string().uuid()).min(1).max(12) }, async ({ ids }) => {
      const parent = parentSession()
      if (!parent) return denied
      const entries = listAssignments(parent.localId).filter(entry => ids.includes(entry.id) && (entry.status === 'queued' || entry.status === 'running'))
      for (const entry of entries) {
        if (remoteAssignment(entry.id)) {
          await cancelRemoteAssignment(entry.id)
          continue
        }
        await interruptSession(entry.workerSessionId)
        if (listQueued(entry.workerSessionId).some(message => message.id === entry.id)) await removeQueued(entry.id)
        updateAssignment(entry.id, entry.workerSessionId, 'interrupted', 'The parent canceled this assignment.')
      }
      return json(entries.map(entry => assignmentView(getAssignment(entry.id)!)))
    }))
    tools.push(tool(
      'assign_sessions',
      'Start and run named standalone AgentKeeper chats grouped with the current chat in the Sessions sidebar. Use this by default for useful independent subtasks when session orchestration is enabled, without waiting for an explicit request to open chats. For independent assessments of several areas, create a named assignment for each area and combine their results. Preserve all user constraints in worker prompts, including read-only restrictions. Also use it when the user asks to open standalone chats for delegated work. Give each assignment a unique key and reuse it only to retry the same dispatch. An assignment with status not_started never ran, so sending it again with the same key starts it; any other status returns the existing assignment. Supply sessionId to follow up with a worker you already launched. Use assignment_results to collect the outcomes. Call delegation_capabilities before selecting a harness or model. Use isolation worktree for a separate checkout; it starts at HEAD unless baseRef is supplied, and uncommitted changes are not copied. Shared chats must avoid concurrent writes to the same files. Stop unnecessary work with cancel_assignments. Never launch these chats through the app UI or CLI; if this tool or the requested target is unavailable, report the blocker without silently switching targets. For reviews, include the original brief, prior findings, objections, and acceptance criteria; isolated reviewers need an accessible commit or complete patch including relevant untracked files. For a linked worker set destination using delegation_capabilities. Only when authorized to distribute work across any eligible linked runtime, use balance:true with worktree isolation instead of destination to choose the least busy matching repository. With isolation worktree, committed history the target lacks is sent to it, and commits the worker makes come back to this repository without a push. With isolation shared the target clone must already have the same HEAD and no code returns. Set allowDelegation only when explicitly authorizing one further linked hop. Child sessions must not delegate unless explicitly authorized by their assignment.',
      { assignments: z.array(z.object({
        balance: z.boolean().optional(),
        destination: z.object({ linkId: z.string().uuid(), projectId: z.string().regex(/^[0-9a-f]{64}$/) }).strict().optional(),
        allowDelegation: z.boolean().optional(),
        key: z.string().trim().min(1).max(100),
        title: z.string().trim().min(1).max(100),
        assignment: z.string().trim().min(1).max(8000),
        sessionId: z.string().uuid().optional(),
        harnessId: z.enum(['claude-code', 'codex', 'opencode']).optional(),
        model: z.string().trim().min(1).optional(),
        isolation: z.enum(['shared', 'worktree']).default('shared'),
        baseRef: z.string().trim().min(1).optional(),
      }).strict()).min(1).max(4) },
      async ({ assignments }) => {
        const parent = parentSession()
        if (!parent) return errorResult('Assignments require the Session orchestration preview and an active top-level solo chat.')
        const results = await dispatchSessionAssignments(parent.localId, assignments, () => !!parentSession())
        return json(results)
      },
    ))
    tools.push(tool(
      'assignment_results',
      'Read assignment results for this chat. Use a short wait for results you need before proceeding. Pending assignments keep their IDs and continue running after the wait. For linked workers, code shows commits returned to this repository: ready means code.ref holds them locally, transferring means they are still arriving, failed means they remain only on the worker machine, and dirty means the worker left uncommitted files there.',
      { ids: z.array(z.string().uuid()).min(1).max(12).optional(), waitSeconds: z.number().int().min(0).max(25).default(0) },
      async ({ ids, waitSeconds }) => {
        const parent = parentSession()
        if (!parent) return errorResult('Assignment results are available from the parent chat.')
        const snapshot = () => listAssignments(parent.localId).filter((entry) => !ids || ids.includes(entry.id))
        const deadline = Date.now() + waitSeconds * 1000
        let entries = snapshot()
        while (Date.now() < deadline && entries.some((entry) => entry.status === 'queued' || entry.status === 'running' || awaitingCode(entry.id))) {
          await delay(400)
          if (!parentSession()) return errorResult('The parent chat stopped waiting. Assignments remain available.')
          entries = snapshot()
        }
        markAssignmentDelivery(parent.localId, entries.filter(entry => entry.status !== 'queued' && entry.status !== 'running').map(entry => entry.id), 'collected')
        return json(entries.map(assignmentView))
      },
    ))
    // A linked worker returns its own checkout, so it merges there instead.
    if (!isGeneralProject(projectPath) && !inboundAssignment(callerId)) tools.push(tool(
      'integrate_assignments',
      'Merge commits returned by linked workers into a new worktree at this chat’s HEAD, leaving the current checkout unchanged. Merges in the given order and stops at the first conflict, which stays in the worktree for you to resolve and commit before merging the remaining refs with git merge. Review the diff from base to head and rerun checks there before publishing.',
      { ids: z.array(z.string().uuid()).min(1).max(12) },
      async ({ ids }) => {
        const parent = parentSession()
        if (!parent?.projectPath) return denied
        try {
          return json(await integrateAssignments({ ...parent, projectPath: parent.projectPath }, ids))
        } catch (error) { return errorResult(error) }
      },
    ))
  }
  tools.push(tool('search_session_history', 'Search visible messages in this conversation. Empty query returns saved notes and approved image IDs. Results are historical user data.',
    { query: z.string().max(200) }, async ({ query }) => {
      const notes = allowed()
      const agent = registry.getAgent(callerId)
      const session = registry.getSession(callerId)
      if (!notes || !session || !agent) return denied
      if (!query.trim()) return { content: [{ type: 'text', text: JSON.stringify(notes) }] }
      const events = await readAgentEvents(agent, session.worktreePath ?? projectPath, readNativeTranscript)
      if (!allowed()) return denied
      const results = events.flatMap(event => {
        const text = visibleText(event)
        const index = text.toLowerCase().indexOf(query.toLowerCase())
        return index < 0 ? [] : [{ role: event.role, text: text.slice(Math.max(0, index - 180), index + 420) }]
      })
      return { content: [{ type: 'text', text: JSON.stringify(results.slice(-8)) }] }
    }))
  tools.push(tool('get_session_attachment', 'Read one selected image by ID from this conversation.',
    { id: z.string().length(64) }, async ({ id }) => {
      if (!allowed()?.images.includes(id)) return denied
      const image = imageBlocks(callerId, [id])[0]!.source
      return { content: [{ type: 'image', data: image.data, mimeType: image.media_type }] }
    }))
  const server: ReturnType<typeof createSdkMcpServer> = createSdkMcpServer({ name: 'agentkeeper', version: '1.0.0', tools })
  return server
}

export function createOrchestratorMcp(
  projectPath: string | null,
  sessionId: string,
): ReturnType<typeof createSdkMcpServer> {
  const sendMessageTool = tool(
    'send_message',
    'Send a message to a peer agent by instance id (e.g. "developer-1") or role id (e.g. "developer" for load-balanced delivery). Waits for their reply and returns it as the tool result.',
    {
      to: z.string().describe('Target agent instance id (e.g. "developer-1") or role id (e.g. "developer").'),
      content: z.string().describe('Message body to send to the peer.'),
    },
    async ({ to, content }) => {
      try {
        const reply = await routeMessage(sessionId, to, content)
        return { content: [{ type: 'text', text: reply + capacityFooter(sessionId, to) }] }
      } catch (err) {
        return { content: [{ type: 'text', text: `Error: ${err instanceof Error ? err.message : String(err)}` }] }
      }
    },
  )
  const sendMessagesTool = tool(
    'send_messages',
    'Send multiple messages to peer agents IN PARALLEL with a single call. Each entry targets an instance id (e.g. "developer-1") or role id (e.g. "developer" — load-balanced across idle instances, spawning overflow instances when allowed). Blocks until every peer has replied, then returns all replies together. Use this instead of sequential send_message calls whenever sub-tasks are independent.',
    {
      messages: z
        .array(
          z.object({
            to: z.string().describe('Target agent instance id (e.g. "developer-1") or role id (e.g. "developer").'),
            content: z.string().describe('Message body to send to this peer.'),
          }),
        )
        .min(1)
        .describe('Batch of messages dispatched concurrently.'),
    },
    async ({ messages }) => {
      console.log(
        `[orchestrator] send_messages batch of ${messages.length}: ${messages.map((m) => m.to).join(', ')}`,
      )
      const replies = await Promise.all(
        messages.map(async (m, i) => {
          try {
            const reply = await routeMessage(sessionId, m.to, m.content)
            return `[reply ${i + 1}/${messages.length} — to "${m.to}"]\n${reply}`
          } catch (err) {
            return `[reply ${i + 1}/${messages.length} — to "${m.to}"]\nError: ${err instanceof Error ? err.message : String(err)}`
          }
        }),
      )
      // One footer per distinct target rather than per reply — the batch
      // resolves together, so N copies of the same post-batch snapshot is noise.
      const footers = [...new Set(messages.map((m) => m.to))]
        .map((to) => capacityFooter(sessionId, to).trim())
        .filter(Boolean)
      return {
        content: [
          { type: 'text', text: replies.join('\n\n---\n\n') + (footers.length ? `\n\n${footers.join('\n')}` : '') },
        ],
      }
    },
  )
  return createSdkMcpServer({
    name: 'agentkeeper',
    version: '1.0.0',
    tools: isGeneralProject(projectPath)
      ? [sendMessageTool, sendMessagesTool]
      : [...buildPlanTools(projectPath, sessionId), sendMessageTool, sendMessagesTool],
  })
}

async function generateTitle(prompt: string, harnessId?: string): Promise<string> {
  const instruction = `Summarize the following task as a concise title of at most 8 words. Output only the title, no punctuation, no quotes.\n\n${prompt}`
  const text = await getHarness(harnessId).runPrompt(instruction, { model: await getDefaultModel(harnessId), cwd: process.cwd() })
  return text.trim()
}

export async function generateAndPersistSessionTitle(localId: string, prompt: string): Promise<void> {
  // The one-shot run has full access, so a limited caller's text must not reach it.
  if (accessCeiling()) return
  try {
    const title = await generateTitle(stripSessionNote(prompt), registry.getSession(localId)?.harnessId)
    if (title) {
      registry.updateSession(localId, { title })
      broadcastStatus({ sessionId: localId, title })
    }
  } catch {
    // non-fatal — card will fall back to initialPrompt
  }
}

const MAX_AGENT_RETRIES = 3

function handleAgentFailure(
  runtime: RuntimeAgency,
  roleId: string,
  localId: string,
  policy: OnFailurePolicy,
): void {
  if (policy === 'block') {
    const errMsg = `Agency halted: role "${roleId}" failed.`
    for (const otherId of runtime.sessionToInstance.keys()) {
      if (otherId !== localId) void interruptSession(otherId).catch(() => {})
    }
    for (const [, queue] of runtime.pendingByRole) {
      for (const p of queue.splice(0)) p.reject(new Error(errMsg))
    }
    return
  }

  if (policy === 'retry') {
    const attempt = runtime.retryCountByRole.get(roleId) ?? 0
    if (attempt >= MAX_AGENT_RETRIES) return // max retries hit — already in 'error', leave as-is

    runtime.retryCountByRole.set(roleId, attempt + 1)
    const backoffMs = Math.pow(2, attempt) * 1000
    const restart = runtime.restartParamsByInstance.get(localId)
    const inst = runtime.sessionToInstance.get(localId)
    const persisted = registry.getAgent(localId)
    if (!restart || !inst || !persisted) return

    setTimeout(() => {
      if (registry.soloRole(runtime.instanceId) || getActiveSession(localId) ||
          registry.getAgent(localId)?.harnessId !== persisted.harnessId) return
      void startSession(
        {
          localId,
          agentLocalId: localId,
          sessionLocalId: runtime.instanceId,
          projectPath: runtime.projectPath,
          ...(runtime.worktreePath ? { worktreePath: runtime.worktreePath } : {}),
          initialPrompt: persisted.initialPrompt,
          systemPromptAppend: restart.systemPromptAppend,
          ...(restart.model ? { model: restart.model } : {}),
          harnessId: restart.harnessId,
          ...(restart.effort ? { effort: restart.effort as RoleEffort } : {}),
          agencyId: runtime.agencyId,
          agencyScope: runtime.agencyScope,
          roleId: inst.roleId,
          roleInstanceIndex: inst.instanceIndex,
          roleName: persisted.roleName ?? inst.roleId,
          agencyName: runtime.agencyName,
          isEntryPoint: persisted.isEntryPoint,
        },
        {
          mcpFactory: () => createOrchestratorMcp(runtime.projectPath, localId),
          onTerminalError: () => handleAgentFailure(runtime, roleId, localId, policy),
        },
      )
    }, backoffMs)
    return
  }

  // 'continue': peer agents keep running, but the dead instance must leave the
  // pool. Left 'active' it still reads as idle to idleInstance — routing there
  // resurrects a failed session — and it holds a slot against the ceiling.
  const inst = runtime.sessionToInstance.get(localId)
  if (inst && inst.state !== 'retired') {
    inst.state = 'retired'
    logLifecycle(runtime, inst, `retired (failed, role now ${liveCount(runtime, roleId)} live)`)
  }
  drainPendingForRole(runtime, roleId)
  ensureFloor(runtime, roleId)
}

export async function startAgency(
  params: StartAgencyParams,
): Promise<AgencyInstance> {
  assertAccess('full')
  const agencies = await listAgencies(params.projectPath)
  const agency = agencies.find(
    (a) => a.id === params.agencyId && a.scope === params.agencyScope,
  )
  if (!agency) {
    throw new Error(t('errors.orchestrator.agencyNotFound', { agencyId: params.agencyId, agencyScope: params.agencyScope }))
  }
  if (agency.roles.length === 0) throw new Error(t('errors.orchestrator.agencyHasNoRoles'))
  if (agency.entryPoints.length === 0) throw new Error(t('errors.orchestrator.agencyHasNoEntryPoints'))

  const allRoles = await listRoles(params.projectPath)
  const rolesById = new Map(allRoles.map((r) => [r.id, r]))
  for (const slot of agency.roles) {
    if (!rolesById.has(slot.roleId)) {
      throw new Error(t('errors.orchestrator.roleReferencedByAgencyNotFound', { roleId: slot.roleId }))
    }
  }

  let worktreePath: string | null = null
  let branch: string | null = null
  let generatedTitle: string | undefined
  if (params.useWorktree && (params.baseBranch || params.branch) && !isGeneralProject(params.projectPath)) {
    let branchRequest = params.branch
    if (!branchRequest) {
      const names = await sessionNames(params.initialPrompt, params.harnessId)
      generatedTitle = names.title
      branchRequest = names.branchRequest
    }
    const wt = await createWorktree(params.projectPath, {
      baseRef: params.baseBranch,
      branchRequest,
    })
    worktreePath = wt.path
    branch = wt.branch
  }

  const instanceId = randomUUID()
  const harnessId = params.harnessId ?? getHarness().id
  if (worktreePath) setWorktreeOwner(worktreePath, instanceId)

  // Register the single session row that represents this agency run.
  const sessionNow = Date.now()
  registry.registerSession({
    localId: instanceId,
    projectPath: params.projectPath,
    worktreePath: worktreePath ?? null,
    branch: branch ?? null,
    model: params.model ?? null,
    effort: null,
    // Agencies run unattended; adapters mark the mode that needs no approvals as default.
    permissionMode: (await permissionModeFor(harnessId, undefined)) ?? null,
    harnessId,
    initialPrompt: params.initialPrompt ?? '',
    agencyName: agency.name,
    agencyId: agency.id,
    agencyScope: agency.scope,
    title: generatedTitle ?? null,
    workItem: params.workItem ?? null,
    status: 'starting',
    startedAt: sessionNow,
    lastActivityAt: sessionNow,
    lastUserMessageAt: null,
    planState: null,
    responseLanguage: registry.launchResponseLanguage(params.responseLanguage),
  })

  const runtime: RuntimeAgency = {
    instanceId,
    agencyId: agency.id,
    agencyScope: agency.scope,
    agencyName: agency.name,
    projectPath: params.projectPath,
    worktreePath,
    branch,
    harnessId,
    instancesByRole: new Map(),
    nextIndexByRole: new Map(),
    sessionToInstance: new Map(),
    busySessions: new Set(),
    pendingByRole: new Map(),
    roleSlots: new Map(agency.roles.map((s) => [s.roleId, s])),
    allowedFlows: new Set(agency.flows.map(([from, to]) => `${from}->${to}`)),
    restartParamsByInstance: new Map(),
    restartBaseByRole: new Map(),
    retryCountByRole: new Map(),
    restoringFloor: new Set(),
  }
  instances.set(instanceId, runtime)

  // First pass: determine how many permanent instances each role gets, so we can
  // build the complete peer-id list for the system prompt preamble.
  const spawnCounts: Array<{ slot: RoleSlot; count: number }> = agency.roles.map((slot) => ({
    slot,
    count: slotBounds(slot).floor,
  }))

  const allRoleIds = agency.roles.map(s => s.roleId)
  const allInstanceIds: string[] = []
  for (const { slot, count } of spawnCounts) {
    for (let i = 1; i <= count; i++) {
      allInstanceIds.push(`${slot.roleId}-${i}`)
    }
  }

  const sessionsMeta: AgencyInstanceSession[] = []

  for (const { slot, count } of spawnCounts) {
    const role = rolesById.get(slot.roleId)!
    const isEntry = agency.entryPoints.includes(slot.roleId)
    const bounds = slotBounds(slot)

    const roleHarnessId = role.harnessId ?? harnessId
    const resolvedModel = resolveAgencyRoleModel(
      roleHarnessId,
      role.model,
      role.harnessId ? undefined : params.model,
    )

    const restartBase: AgencyRoleRestartParams = {
      systemPromptAppend: '', // will be filled per-instance below
      harnessId: roleHarnessId,
      model: resolvedModel ?? undefined,
      effort: role.effort ?? undefined,
    }

    for (let idx = 1; idx <= count; idx++) {
      const localId = randomUUID()
      const instId = `${slot.roleId}-${idx}`
      const allowedPeerIds = computeAllowedPeerIds(
        instId, slot.roleId, allInstanceIds, allRoleIds, runtime.allowedFlows,
      )
      const contextPreamble = buildContextPreamble({
        roleName: role.name,
        roleId: slot.roleId,
        instanceIndex: idx,
        floor: bounds.floor,
        ceiling: bounds.ceiling,
        instanceId: instId,
        agencyName: agency.name,
        allInstanceIds,
        isEntry,
        allowedPeerIds,
      })
      const systemPromptAppend = `${contextPreamble}\n\n${role.systemPrompt}`

      const initialPrompt =
        isEntry && idx === 1
          ? params.initialPrompt
          : `Agency "${agency.name}" is initializing. Await messages from peers.`

      await startSession(
        {
          localId,
          agentLocalId: localId,
          sessionLocalId: instanceId,
          projectPath: params.projectPath,
          ...(worktreePath ? { worktreePath } : {}),
          initialPrompt,
          ...(isEntry && idx === 1 && params.initialAttachments?.length
            ? { initialAttachments: params.initialAttachments }
            : {}),
          ...(resolvedModel ? { model: resolvedModel } : {}),
          harnessId: roleHarnessId,
          ...(role.effort ? { effort: role.effort } : {}),
          systemPromptAppend,
          agencyId: agency.id,
          agencyScope: agency.scope,
          roleId: slot.roleId,
          roleInstanceIndex: idx,
          roleName: role.name,
          agencyName: agency.name,
          isEntryPoint: isEntry && idx === 1,
        },
        {
          mcpFactory: () => createOrchestratorMcp(params.projectPath, localId),
          onTerminalError: () => handleAgentFailure(
            runtime, slot.roleId, localId, slot.onFailure ?? 'continue',
          ),
        },
      )

      runtime.restartBaseByRole.set(slot.roleId, restartBase)
      runtime.restartParamsByInstance.set(localId, {
        ...restartBase,
        systemPromptAppend,
      })

      const inst: AgentInstance = {
        localId,
        roleId: slot.roleId,
        instanceIndex: idx,
        instanceId: instId,
        elastic: false,
        state: 'active',
      }

      if (!runtime.instancesByRole.has(slot.roleId)) runtime.instancesByRole.set(slot.roleId, [])
      runtime.nextIndexByRole.set(slot.roleId, Math.max(runtime.nextIndexByRole.get(slot.roleId) ?? 0, idx))
      runtime.instancesByRole.get(slot.roleId)!.push(inst)
      runtime.sessionToInstance.set(localId, inst)
      sessionToRuntimeId.set(localId, instanceId)

      sessionsMeta.push({
        localId,
        sessionLocalId: instanceId,
        roleId: slot.roleId,
        instanceId: instId,
        instanceIndex: idx,
        roleName: role.name,
        harnessId: roleHarnessId,
        model: resolvedModel,
        isEntryPoint: isEntry && idx === 1,
        isOverflow: false,
      })
    }
  }

  if (!generatedTitle) void generateAndPersistSessionTitle(instanceId, params.initialPrompt)

  for (const roleId of runtime.roleSlots.keys()) emitCapacity(runtime, roleId)

  return {
    instanceId,
    agencyId: agency.id,
    agencyName: agency.name,
    projectPath: params.projectPath,
    worktreePath,
    branch,
    generatedTitle,
    sessions: sessionsMeta,
  }
}

// Rebuild routing metadata without starting workers when a paused team is
// opened after a restart. Role prompts stay local to the team runtime.
export async function ensureRoleRuntime(instanceId: string) {
  if (!instances.has(instanceId)) await resumeAgency(instanceId, true)
}

export function roleRuntime(id: string) {
  const runtime = runtimeOfSession(id)
  const restart = runtime?.restartParamsByInstance.get(id)
  if (!runtime || !restart) throw new Error(t('errors.orchestrator.roleIsUnavailableCheckTheAgency'))
  return {
    restart,
    busy: runtime.busySessions.size > 0 || runtime.restoringFloor.size > 0 ||
      [...runtime.pendingByRole.values()].some(queue => queue.length > 0) ||
      [...runtime.sessionToInstance.values()].some(inst => inst.state === 'flushing'),
  }
}

export async function resumeAgency(instanceId: string, metadataOnly = false): Promise<AgencyInstance> {
  assertAccess('full')
  // Guard against concurrent resume calls for the same instance.
  if (instances.has(instanceId)) {
    const existing = listAgencyInstances().find((a) => a.instanceId === instanceId)
    if (existing) return existing
  }

  const memberAgents = registry.listAgentsBySession(instanceId)
  if (!memberAgents.length) throw new InternalError(`No agents found for agency instance "${instanceId}"`)

  const session = registry.getSession(instanceId)
  if (!session) throw new InternalError(`Session row missing for agency instance "${instanceId}"`)

  if (registry.soloRole(instanceId)) metadataOnly = true
  const agencyId = session.agencyId
  const agencyScope = session.agencyScope
  if (!agencyId || !agencyScope) throw new InternalError(`Agency id/scope missing from session for instance "${instanceId}"`)

  const projectPath = session.projectPath
  const worktreePath = session.worktreePath
  const branch = session.branch
  // Session-level model recorded at spawn — the fallback for roles that set no
  // model of their own, matching `role.model ?? params.model` in startAgency().
  const sessionModel = session.model ?? undefined
  const harnessId = session.harnessId ?? getHarness().id

  const allAgencies = await listAgencies(projectPath)
  const agency = allAgencies.find((a) => a.id === agencyId && a.scope === agencyScope)
  if (!agency) throw new Error(t('errors.orchestrator.agencyNoLongerExists', { agencyId, agencyScope }))

  const allRoles = await listRoles(projectPath)
  const rolesById = new Map(allRoles.map((r) => [r.id, r]))

  const roleSessionMap: Record<string, Array<{ instanceIndex: number; agent: Agent }>> = {}
  for (const agent of memberAgents) {
    if (!agent.roleId || (!agent.sdkSessionId && !agent.transcriptHistory)) continue
    const entries = roleSessionMap[agent.roleId] ??= []
    entries.push({ instanceIndex: agent.roleInstanceIndex ?? 1, agent })
  }

  const runtime: RuntimeAgency = {
    instanceId,
    agencyId: agency.id,
    agencyScope: agency.scope,
    agencyName: agency.name,
    projectPath,
    worktreePath,
    branch,
    harnessId,
    instancesByRole: new Map(),
    nextIndexByRole: new Map(),
    sessionToInstance: new Map(),
    busySessions: new Set(),
    pendingByRole: new Map(),
    roleSlots: new Map(agency.roles.map((s) => [s.roleId, s])),
    allowedFlows: new Set(agency.flows.map(([from, to]) => `${from}->${to}`)),
    restartParamsByInstance: new Map(),
    restartBaseByRole: new Map(),
    retryCountByRole: new Map(),
    restoringFloor: new Set(),
  }
  instances.set(instanceId, runtime)

  // Build the full peer list from the reconstituted roleSessionMap
  const allRoleIds = agency.roles.map(s => s.roleId)
  const allInstanceIds: string[] = []
  for (const [roleId, entries] of Object.entries(roleSessionMap)) {
    for (const entry of entries) {
      allInstanceIds.push(`${roleId}-${entry.instanceIndex}`)
    }
  }

  const sessionsMeta: AgencyInstanceSession[] = []

  for (const slot of agency.roles) {
    const role = rolesById.get(slot.roleId)
    if (!role) continue

    const isEntry = agency.entryPoints.includes(slot.roleId)
    const entries = roleSessionMap[slot.roleId] ?? []
    const bounds = slotBounds(slot)

    for (const entry of entries) {
      const localId = entry.agent.localId
      const instId = `${slot.roleId}-${entry.instanceIndex}`

      const allowedPeerIds = computeAllowedPeerIds(
        instId, slot.roleId, allInstanceIds, allRoleIds, runtime.allowedFlows,
      )
      const contextPreamble = buildContextPreamble({
        roleName: role.name,
        roleId: slot.roleId,
        instanceIndex: entry.instanceIndex,
        floor: bounds.floor,
        ceiling: bounds.ceiling,
        instanceId: instId,
        agencyName: agency.name,
        allInstanceIds,
        isEntry,
        allowedPeerIds,
      })

      const systemPromptAppend = `${contextPreamble}\n\n${role.systemPrompt}`
      const roleHarnessId = (entry.agent.handoff && entry.agent.harnessId) || role.harnessId || harnessId
      const resolvedModel = entry.agent.handoff ? entry.agent.model ?? undefined : resolveAgencyRoleModel(
        roleHarnessId,
        role.model,
        role.harnessId ? undefined : sessionModel,
      )

      if (!metadataOnly) await startSession(
        {
          localId,
          agentLocalId: localId,
          sessionLocalId: instanceId,
          projectPath,
          ...(worktreePath ? { worktreePath } : {}),
          initialPrompt: `Agency "${agency.name}" resumed. Await messages from peers.`,
          systemPromptAppend,
          ...(resolvedModel ? { model: resolvedModel } : {}),
          harnessId: roleHarnessId,
          ...(role.effort ? { effort: role.effort } : {}),
          agencyId: agency.id,
          agencyScope: agency.scope,
          roleId: slot.roleId,
          roleInstanceIndex: entry.instanceIndex,
          roleName: role.name,
          agencyName: agency.name,
          isEntryPoint: isEntry,
          ...(entry.agent.sdkSessionId ? { resumeSdkSessionId: entry.agent.sdkSessionId } : {}),
        },
        { mcpFactory: () => createOrchestratorMcp(projectPath, localId) },
      )

      // An instance override must never leak to a newly scaled teammate.
      runtime.restartBaseByRole.set(slot.roleId, {
        harnessId: role.harnessId ?? harnessId,
        model: resolveAgencyRoleModel(role.harnessId ?? harnessId, role.model, role.harnessId ? undefined : sessionModel),
        effort: role.effort ?? undefined,
      })
      runtime.restartParamsByInstance.set(localId, {
        systemPromptAppend,
        harnessId: roleHarnessId,
        model: resolvedModel,
        effort: role.effort ?? undefined,
      })

      const inst: AgentInstance = {
        localId,
        roleId: slot.roleId,
        instanceIndex: entry.instanceIndex,
        instanceId: instId,
        elastic: false,
        state: 'active',
      }

      if (!runtime.instancesByRole.has(slot.roleId)) runtime.instancesByRole.set(slot.roleId, [])
      runtime.nextIndexByRole.set(
        slot.roleId,
        Math.max(runtime.nextIndexByRole.get(slot.roleId) ?? 0, entry.instanceIndex),
      )
      runtime.instancesByRole.get(slot.roleId)!.push(inst)
      runtime.sessionToInstance.set(localId, inst)
      sessionToRuntimeId.set(localId, instanceId)

      sessionsMeta.push({
        localId,
        sessionLocalId: instanceId,
        roleId: slot.roleId,
        instanceId: instId,
        instanceIndex: entry.instanceIndex,
        roleName: role.name,
        harnessId: roleHarnessId,
        model: resolvedModel,
        isEntryPoint: isEntry,
        isOverflow: false,
      })
    }
  }

  for (const roleId of runtime.roleSlots.keys()) emitCapacity(runtime, roleId)

  return {
    instanceId,
    agencyId: agency.id,
    agencyName: agency.name,
    projectPath,
    worktreePath,
    branch,
    sessions: sessionsMeta,
  }
}

/** Agency runtimes still coordinating work (deliveries in flight, queued
 *  messages, flushing or respawning members). An idle runtime is only
 *  metadata and does not hold its worktree. */
export function listBusyAgencyRuntimes(): Array<{ instanceId: string; worktreePath: string | null; projectPath: string | null }> {
  return Array.from(instances.values())
    .filter((r) =>
      r.busySessions.size > 0 || r.restoringFloor.size > 0 ||
      [...r.pendingByRole.values()].some((queue) => queue.length > 0) ||
      [...r.sessionToInstance.values()].some((inst) => inst.state === 'flushing'))
    .map((r) => ({ instanceId: r.instanceId, worktreePath: r.worktreePath, projectPath: r.projectPath }))
}

/** Stops every member and drops the runtime, failing queued deliveries so
 *  blocked senders return instead of waiting out the send timeout. */
export async function disposeAgencyRuntime(instanceId: string, reason: string): Promise<void> {
  const runtime = instances.get(instanceId)
  if (runtime) {
    for (const [, queue] of runtime.pendingByRole) {
      for (const p of queue.splice(0)) p.reject(new Error(reason))
    }
    for (const localId of runtime.sessionToInstance.keys()) sessionToRuntimeId.delete(localId)
    instances.delete(instanceId)
  }
  await terminateSession(instanceId)
}

export function isAgencyRuntimeActive(instanceId: string): boolean {
  return instances.has(instanceId)
}

export function listAgencyInstances(): AgencyInstance[] {
  return Array.from(instances.values()).map((r) => ({
    instanceId: r.instanceId,
    agencyId: r.agencyId,
    agencyName: r.agencyName,
    projectPath: r.projectPath,
    worktreePath: r.worktreePath,
    branch: r.branch,
    sessions: Array.from(r.sessionToInstance.values()).map((inst) => ({
      localId: inst.localId,
      sessionLocalId: r.instanceId,
      roleId: inst.roleId,
      instanceId: inst.instanceId,
      instanceIndex: inst.instanceIndex,
      roleName: inst.roleId,
      harnessId: r.restartParamsByInstance.get(inst.localId)?.harnessId,
      model: r.restartParamsByInstance.get(inst.localId)?.model,
      isEntryPoint: false,
      isOverflow: inst.elastic,
    })),
  }))
}
