import { pruneSessionTurnRefs } from './turn-snapshots'
import { writeContext } from './context-store'
import { desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { getDb } from './db/index'
import { agencyHandoffs, agents, sessions } from './db/schema'
import type { Agent, AgencyScope, LiveSessionStatus, PlanTodo, RoleEffort, Session } from '../shared/ipc-contract'
import { settingsStore } from './settings'
import { isResponseLanguage, resolveResponseLanguage, type ResponseLanguage, type SessionLanguageSetting } from '../shared/session-language'
export type { Agent, Session }

const SESSION_CAP = 100

function projectPathCondition(projectPath: string | null) {
  return projectPath === null ? isNull(sessions.projectPath) : eq(sessions.projectPath, projectPath)
}

export interface HandoffRecord {
  instanceIndex: number
  summary: string
  timestamp: number
}

function rowToSession(row: typeof sessions.$inferSelect): Session {
  return {
    localId: row.localId,
    parentSessionId: row.parentSessionId,
    projectPath: row.projectPath,
    worktreePath: row.worktreePath ?? null,
    branch: row.branch ?? null,
    model: row.model ?? null,
    effort: row.effort as RoleEffort | null,
    permissionMode: row.permissionMode as Session['permissionMode'],
    harnessId: row.harnessId ?? 'claude-code',
    initialPrompt: row.initialPrompt,
    agencyName: row.agencyName ?? null,
    agencyId: row.agencyId ?? null,
    agencyScope: (row.agencyScope as AgencyScope) ?? null,
    title: row.title ?? null,
    workItem: row.workItemSourceId && row.workItemId && row.workItemExternalRef
      ? {
          sourceId: row.workItemSourceId,
          itemId: row.workItemId,
          externalRef: row.workItemExternalRef,
          ...(row.workItemTitle ? { title: row.workItemTitle } : {}),
        }
      : null,
    planState: row.planState ? (JSON.parse(row.planState) as PlanTodo[]) : null,
    status: row.status as LiveSessionStatus,
    startedAt: row.startedAt,
    lastActivityAt: row.lastActivityAt,
    lastUserMessageAt: row.lastUserMessageAt ?? null,
    responseLanguage: isResponseLanguage(row.responseLanguage) ? row.responseLanguage : null,
  }
}

function rowToAgent(row: typeof agents.$inferSelect): Agent {
  return {
    localId: row.localId,
    sessionLocalId: row.sessionLocalId,
    sdkSessionId: row.sdkSessionId ?? null,
    handoff: row.handoff ?? undefined,
    transcriptHistory: row.transcriptHistory ?? undefined,
    harnessId: row.harnessId ?? null,
    model: row.model ?? null,
    roleId: row.roleId ?? null,
    roleName: row.roleName ?? null,
    roleInstanceIndex: row.roleInstanceIndex ?? null,
    initialPrompt: row.initialPrompt,
    isEntryPoint: row.isEntryPoint === 1,
    status: row.status as LiveSessionStatus,
    startedAt: row.startedAt,
    lastActivityAt: row.lastActivityAt,
  }
}

export function computeSessionStatus(agentList: Agent[]): LiveSessionStatus {
  if (agentList.length === 0) return 'idle'
  if (agentList.some(a => a.status === 'running' || a.status === 'starting')) return 'running'
  if (agentList.some(a => a.status === 'blocked')) return 'blocked'
  if (agentList.every(a => a.status === 'completed')) return 'completed'
  if (agentList.every(a => a.status === 'inactive')) return 'inactive'
  if (agentList.some(a => a.status === 'error')) return 'error'
  return 'idle'
}

// ── Session CRUD ──────────────────────────────────────────────────────────────

let sessionRegisteredNotifier: ((localId: string) => void) | null = null

// Fired once when a brand-new session row is inserted (not on resume/update),
// so clients that didn't initiate the create — desktop renderer, mobile — can
// refresh their session list.
export function setSessionRegisteredNotifier(fn: (localId: string) => void): void {
  sessionRegisteredNotifier = fn
}

let sessionDeletedNotifier: ((localId: string) => void) | null = null

// Fired when a session row is deleted, so clients that didn't initiate the
// delete — desktop renderer, mobile — can drop it from their lists.
export function setSessionDeletedNotifier(fn: (localId: string) => void): void {
  sessionDeletedNotifier = fn
}

export function registerSession(session: Session): void {
  const db = getDb()
  const existing = db.select({ localId: sessions.localId })
    .from(sessions)
    .where(eq(sessions.localId, session.localId))
    .get()
  db.insert(sessions).values({
    localId: session.localId,
    parentSessionId: session.parentSessionId ?? null,
    projectPath: session.projectPath,
    worktreePath: session.worktreePath ?? null,
    branch: session.branch ?? null,
    model: session.model ?? null,
    effort: session.effort ?? null,
    permissionMode: session.permissionMode ?? null,
    harnessId: session.harnessId ?? 'claude-code',
    initialPrompt: session.initialPrompt ?? '',
    agencyName: session.agencyName ?? null,
    agencyId: session.agencyId ?? null,
    agencyScope: session.agencyScope ?? null,
    title: session.title ?? null,
    workItemSourceId: session.workItem?.sourceId ?? null,
    workItemId: session.workItem?.itemId ?? null,
    workItemExternalRef: session.workItem?.externalRef ?? null,
    workItemTitle: session.workItem?.title ?? null,
    status: session.status ?? 'idle',
    startedAt: session.startedAt,
    lastActivityAt: session.lastActivityAt,
    responseLanguage: session.responseLanguage ?? null,
  }).onConflictDoUpdate({
    target: sessions.localId,
    set: {
      status: session.status ?? 'idle',
      lastActivityAt: session.lastActivityAt,
    },
  }).run()

  // Cap sessions at SESSION_CAP per project (all sessions are top-level after migration).
  const all = db.select({ localId: sessions.localId, lastActivityAt: sessions.lastActivityAt })
    .from(sessions)
    .where(projectPathCondition(session.projectPath))
    .orderBy(sessions.lastActivityAt)
    .all()

  if (all.length > SESSION_CAP) {
    const toDelete = all.slice(0, all.length - SESSION_CAP)
    for (const s of toDelete) {
      db.delete(sessions).where(eq(sessions.localId, s.localId)).run()
    }
  }

  if (!existing) sessionRegisteredNotifier?.(session.localId)
}

export function updateSession(localId: string, partial: Partial<Session>): void {
  const { planState, ...rest } = partial
  const dbSet: Partial<typeof sessions.$inferInsert> = rest as Partial<typeof sessions.$inferInsert>
  if ('planState' in partial) {
    dbSet.planState = planState ? JSON.stringify(planState) : null
  }
  getDb().update(sessions).set(dbSet).where(eq(sessions.localId, localId)).run()
}

export function getSession(localId: string): Session | null {
  const row = getDb().select().from(sessions).where(eq(sessions.localId, localId)).get()
  return row ? rowToSession(row) : null
}

/** Harness of the most-recent session whose worktree or project matches `path`.
 *  Used to pin path-scoped side tasks (commit suggestion) to the harness that
 *  produced the work, rather than the global active default. */
export function findHarnessForPath(path: string): string | undefined {
  const row = getDb()
    .select({ harnessId: sessions.harnessId })
    .from(sessions)
    .where(or(eq(sessions.worktreePath, path), eq(sessions.projectPath, path)))
    .orderBy(desc(sessions.lastActivityAt))
    .get()
  return row?.harnessId ?? undefined
}

export function listSessions(projectPath: string | null): Session[] {
  return getDb()
    .select()
    .from(sessions)
    .where(projectPathCondition(projectPath))
    .orderBy(desc(sql`IFNULL(${sessions.lastUserMessageAt}, ${sessions.startedAt})`))
    .all()
    .map(rowToSession)
}

export function listAllSessions(): Session[] {
  return getDb()
    .select()
    .from(sessions)
    .orderBy(desc(sql`IFNULL(${sessions.lastUserMessageAt}, ${sessions.startedAt})`))
    .all()
    .map(rowToSession)
}

export async function deleteSession(localId: string): Promise<void> {
  await pruneSessionTurnRefs(localId)
  getDb().delete(sessions).where(eq(sessions.localId, localId)).run()
  sessionDeletedNotifier?.(localId)
}

export async function deleteAgency(instanceId: string): Promise<void> {
  await pruneSessionTurnRefs(instanceId)
  const db = getDb()
  db.delete(agencyHandoffs).where(eq(agencyHandoffs.agencyInstanceId, instanceId)).run()
  // ON DELETE CASCADE on agents → sessions handles agents rows.
  db.delete(sessions).where(eq(sessions.localId, instanceId)).run()
  sessionDeletedNotifier?.(instanceId)
}

export async function deleteAllForProject(projectPath: string | null): Promise<void> {
  const db = getDb()
  // Collect session ids that are also agency instance ids before deleting so we can clean up handoffs.
  const sessionIds = db.select({ localId: sessions.localId })
    .from(sessions)
    .where(projectPathCondition(projectPath))
    .all()
    .map((s) => s.localId)
  for (const id of sessionIds) {
    await pruneSessionTurnRefs(id)
    db.delete(agencyHandoffs).where(eq(agencyHandoffs.agencyInstanceId, id)).run()
  }
  db.delete(sessions).where(projectPathCondition(projectPath)).run()
}

export function touchSession(localId: string): void {
  getDb().update(sessions).set({ lastActivityAt: Date.now() }).where(eq(sessions.localId, localId)).run()
}

export function touchSessionUserMessage(localId: string): void {
  getDb().update(sessions).set({ lastUserMessageAt: Date.now() }).where(eq(sessions.localId, localId)).run()
}

// ── Agent CRUD ────────────────────────────────────────────────────────────────

export function registerAgent(agent: Agent): void {
  getDb().insert(agents).values({
    localId: agent.localId,
    sessionLocalId: agent.sessionLocalId,
    sdkSessionId: agent.sdkSessionId ?? null,
    harnessId: agent.harnessId ?? null,
    model: agent.model ?? null,
    roleId: agent.roleId ?? null,
    roleName: agent.roleName ?? null,
    roleInstanceIndex: agent.roleInstanceIndex ?? null,
    initialPrompt: agent.initialPrompt ?? '',
    isEntryPoint: agent.isEntryPoint ? 1 : 0,
    status: agent.status ?? 'idle',
    startedAt: agent.startedAt,
    lastActivityAt: agent.lastActivityAt,
  }).onConflictDoUpdate({
    target: agents.localId,
    set: {
      sdkSessionId: agent.sdkSessionId ?? null,
      status: agent.status ?? 'idle',
      lastActivityAt: agent.lastActivityAt,
    },
  }).run()
}

export function updateAgent(localId: string, partial: Partial<Agent>): void {
  const dbSet: Partial<typeof agents.$inferInsert> = {}
  if (partial.handoff) dbSet.handoff = partial.handoff
  if (partial.transcriptHistory) dbSet.transcriptHistory = partial.transcriptHistory
  if (partial.sdkSessionId !== undefined) dbSet.sdkSessionId = partial.sdkSessionId
  if (partial.harnessId !== undefined) dbSet.harnessId = partial.harnessId
  if (partial.model !== undefined) dbSet.model = partial.model
  if (partial.status !== undefined) dbSet.status = partial.status
  if (partial.lastActivityAt !== undefined) dbSet.lastActivityAt = partial.lastActivityAt
  if (partial.roleId !== undefined) dbSet.roleId = partial.roleId
  if (partial.roleName !== undefined) dbSet.roleName = partial.roleName
  if (partial.roleInstanceIndex !== undefined) dbSet.roleInstanceIndex = partial.roleInstanceIndex
  if (partial.initialPrompt !== undefined) dbSet.initialPrompt = partial.initialPrompt
  if (partial.isEntryPoint !== undefined) dbSet.isEntryPoint = partial.isEntryPoint ? 1 : 0
  if (Object.keys(dbSet).length === 0) return
  getDb().update(agents).set(dbSet).where(eq(agents.localId, localId)).run()
}

export function soloRole(sessionId: string) {
  return listAgentsBySession(sessionId).find(agent => agent.handoff?.solo)
}

export function changeRoleTarget(agent: Agent, target: Partial<Agent>, prepared: ReturnType<typeof import('./session-context').prepareChoice>) {
  getDb().transaction(() => {
    writeContext(agent.localId, 'notes', prepared.notes)
    writeContext(agent.localId, 'pending', prepared.pending)
    updateAgent(agent.localId, { ...target, status: 'idle', lastActivityAt: Date.now() })
    updateSession(agent.sessionLocalId, { status: computeSessionStatus(listAgentsBySession(agent.sessionLocalId)), lastActivityAt: Date.now() })
  })
}

export function changeSoloTarget(
  localId: string,
  target: Pick<Session, 'harnessId' | 'model' | 'effort' | 'permissionMode'>,
  native: Pick<Agent, 'sdkSessionId' | 'transcriptHistory'>,
  prepared?: ReturnType<typeof import('./session-context').prepareChoice>,
): void {
  getDb().transaction(() => {
    if (prepared) {
      writeContext(localId, 'notes', prepared.notes)
      writeContext(localId, 'pending', prepared.pending)
    }
    const common = { status: 'idle' as const, lastActivityAt: Date.now() }
    updateSession(localId, { ...common, ...target })
    updateAgent(localId, { ...common, ...native, harnessId: target.harnessId, model: target.model })
  })
}

export function getAgent(localId: string): Agent | null {
  const row = getDb().select().from(agents).where(eq(agents.localId, localId)).get()
  return row ? rowToAgent(row) : null
}

export function getAgentBySdkId(sdkSessionId: string): Agent | undefined {
  const row = getDb().select().from(agents).where(eq(agents.sdkSessionId, sdkSessionId)).get()
  return row ? rowToAgent(row) : undefined
}

export function listAgentsBySession(sessionLocalId: string): Agent[] {
  return getDb()
    .select()
    .from(agents)
    .where(eq(agents.sessionLocalId, sessionLocalId))
    .all()
    .map(rowToAgent)
}

// Native CLI threads have globally unique IDs. Check earlier history segments
// too, including sessions registered under a different project or worktree.
export function tracksNativeSession(id: string): boolean {
  const key = id.toLowerCase()
  return getDb().select({ sdkSessionId: agents.sdkSessionId, history: agents.transcriptHistory })
    .from(agents).all().some(row => row.sdkSessionId?.toLowerCase() === key ||
      row.history?.some(segment => segment.sdkSessionId.toLowerCase() === key))
}

export function listTrackedSdkIds(projectPath: string | null): string[] {
  const db = getDb()
  return db
    .select({ sdkSessionId: agents.sdkSessionId, history: agents.transcriptHistory })
    .from(agents)
    .innerJoin(sessions, eq(agents.sessionLocalId, sessions.localId))
    .where(projectPathCondition(projectPath))
    .all()
    .flatMap(r => [...(r.history ?? []).map(segment => segment.sdkSessionId), ...(r.sdkSessionId ? [r.sdkSessionId] : [])])
}

// ── Handoffs ──────────────────────────────────────────────────────────────────

export function addHandoff(
  agencyInstanceId: string,
  roleId: string,
  instanceIndex: number,
  summary: string,
): void {
  getDb().insert(agencyHandoffs).values({
    agencyInstanceId,
    roleId,
    instanceIndex,
    summary,
    createdAt: Date.now(),
  }).run()
}

export function getHandoffsByRole(agencyInstanceId: string): Map<string, HandoffRecord[]> {
  const rows = getDb()
    .select()
    .from(agencyHandoffs)
    .where(eq(agencyHandoffs.agencyInstanceId, agencyInstanceId))
    .all()

  const result = new Map<string, HandoffRecord[]>()
  for (const row of rows) {
    let list = result.get(row.roleId)
    if (!list) { list = []; result.set(row.roleId, list) }
    list.push({ instanceIndex: row.instanceIndex, summary: row.summary, timestamp: row.createdAt })
  }
  return result
}

// ── Maintenance ───────────────────────────────────────────────────────────────

// Reset any sessions/agents that were left in a non-terminal state by a
// previous app process. Called once at startup before any live agents exist.
export function resetStaleRunning(): void {
  const db = getDb()
  const staleStatuses = ['running', 'starting', 'blocked']
  db.update(agents)
    .set({ status: 'inactive' })
    .where(inArray(agents.status, staleStatuses))
    .run()
  db.update(sessions)
    .set({ status: 'inactive' })
    .where(inArray(sessions.status, staleStatuses))
    .run()
}

// Prune only when the user has opted in. Called on app startup and shutdown.
export function pruneExpiredIfEnabled(): void {
  const { sessionExpiryEnabled, sessionExpiryDays } = settingsStore.get()
  if (!sessionExpiryEnabled) return
  pruneExpired(sessionExpiryDays)
}

export function pruneExpired(thresholdDays: number | null): void {
  if (thresholdDays === null) return
  const db = getDb()
  const cutoff = Date.now() - thresholdDays * 86_400_000
  const expiredIds = db.select({ id: sessions.localId })
    .from(sessions)
    .where(lt(sessions.lastActivityAt, cutoff))
    .all()
    .map((r) => r.id)
  for (const id of expiredIds) {
    db.delete(agencyHandoffs).where(eq(agencyHandoffs.agencyInstanceId, id)).run()
  }
  // ON DELETE CASCADE removes agents rows when sessions rows are deleted.
  db.delete(sessions).where(lt(sessions.lastActivityAt, cutoff)).run()
}

// ── Legacy helpers (kept temporarily for session:input handler compat) ────────

export function getSessionBySdkId(sdkSessionId: string): Session | undefined {
  const agent = getAgentBySdkId(sdkSessionId)
  if (!agent) return undefined
  return getSession(agent.sessionLocalId) ?? undefined
}

export function listSessionsByAgency(agencyInstanceId: string): Agent[] {
  return listAgentsBySession(agencyInstanceId)
}

export function getSessionRoleInstanceIndex(localId: string): number | null {
  return getAgent(localId)?.roleInstanceIndex ?? null
}

/** The reply language a session launched now gets. */
export function launchResponseLanguage(requested?: SessionLanguageSetting | null): ResponseLanguage {
  const settings = settingsStore.get()
  return resolveResponseLanguage(requested, settings.defaultSessionLanguage, settings.locale)
}
