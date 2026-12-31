import { samePayload } from '@/lib/composerText'
import {speakable} from '@shared/speakable'
import { historyCursor, readOlder, type Cursor } from '@/lib/transcriptPages'
import { asSubagentEvent, isNativeSubagentCall, isSubagentEvent } from '@shared/subagents'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, reactive, ref, toRaw, watch } from 'vue'
import { toast } from 'vue-sonner'
import router from '../router'
import type {
  Agency,
  AgencyRoleCapacity,
  Agent,
  Attachment,
  LiveSessionStatus,
  PermissionMode,
  QueuedMessage,
  Role,
  RoleEffort,
  Session,
  SessionSummary,
  StartSessionParams,
  TranscriptEvent,
  UsageLimitHold,
} from '@shared/ipc-contract'
import { isGeneralProject } from '@shared/ipc-contract'
import { hasSuccessfulFileEdit } from '@/lib/successfulFileEdit'
import { harnessStreamToTranscriptEvent, mergeThinkingChunk, sdkMessageToTranscriptEvent, stampCompletion } from '@/lib/sdk-normalize'
import { playNotificationSound } from '@/lib/notificationSound'
import { createSessionAlerts } from '@/lib/sessionAlerts'
import { isQuestionTool } from '@shared/question-tools'
import { isMuted, needsAttention, type NotificationReason } from '@shared/notifications'
import { queryClient } from '@/lib/queryClient'
import { queryKeys } from '@/lib/queryKeys'
import { t } from '@/i18n'
import { player } from '@/voice/player'
import { stripSessionNote, type ResponseLanguage } from '@shared/session-language'
import { displayPath, LOCAL_RUNTIME_ID, rawOf, runtimeOf, runtimeRef, scopeRef, type RuntimeId } from '@shared/runtime-identity'
import { useRuntimesStore } from './runtimes'

/** Renderer-only configuration captured while a session is still a draft. */
export interface DraftSessionConfig {
  /** 'scope:id' of selected agency, or '' for none (plain session). */
  agencyKey: string
  /** Selected role id, or '' for freeform. Ignored when agencyKey is set. */
  roleId: string
  useWorktree: boolean
  branch: string
  branchTouched: boolean
  effortTouched: boolean
  /** Working behavior, distinct from command/filesystem permission policy. */
  interactionMode: 'build' | 'plan'
  /** IDs of McpServerEntry items from AppSettings.mcpServers to activate. */
  mcpServerIds: string[]
}

export interface LiveSession extends Session {
  historical?: boolean
  // Runtime-only — not persisted, not IPC-transferable
  older?: Record<string, Cursor | undefined>
  /** Loaded events in chronological order. */
  events: TranscriptEvent[]
  /** Per-agent event streams. Key = agentLocalId. */
  agentEvents: Record<string, TranscriptEvent[]>
  /** Agents running within this session. */
  agents: Agent[]
  error: string | null
  agencyPrompt: string | null
  interruptedAt: number | null
  /** A question tool holds the turn open. The status stays `running`, so the turn can still be stopped. */
  awaitsAnswer?: boolean
  currentTurnStartedAt: number | null
  currentTurnEndedAt: number | null
  isDraft: boolean
  draftConfig: DraftSessionConfig | null
  draftMessage: string
  draftAttachments: Attachment[]
}

function computeSessionStatus(agentList: Agent[]): LiveSessionStatus {
  if (agentList.length === 0) return 'idle'
  if (agentList.some(a => a.status === 'running' || a.status === 'starting')) return 'running'
  if (agentList.some(a => a.status === 'blocked')) return 'blocked'
  if (agentList.every(a => a.status === 'completed')) return 'completed'
  if (agentList.every(a => a.status === 'inactive')) return 'inactive'
  if (agentList.some(a => a.status === 'error')) return 'error'
  return 'idle'
}

function plainParams(p: StartSessionParams): StartSessionParams {
  // JSON round-trip strips Vue reactive Proxies at any depth (e.g. an array
  // accessed through a role proxy).
  return JSON.parse(JSON.stringify(toRaw(p))) as StartSessionParams
}

function cryptoRandomId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function newSessionRef(runtimeId: RuntimeId): string {
  return runtimeRef(runtimeId, cryptoRandomId())
}

const LOCAL_INITIAL_USER_PREFIX = 'local-initial-user:'

function eventText(event: TranscriptEvent): string {
  return event.content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map(block => block.text)
    .join('\n')
}

/** Guarantee that a successfully accepted opening prompt is visible even when
 * the harness does not echo its initial user event back to the renderer. */
function ensureInitialUserEvent(
  session: LiveSession,
  agentLocalId: string,
  prompt: string,
  attachments: Attachment[] = [],
): void {
  prompt = stripSessionNote(prompt)
  const agentEvents = session.agentEvents[agentLocalId] ?? (session.agentEvents[agentLocalId] = [])
  if (agentEvents.some(event => event.role === 'user' && eventText(event) === prompt)) return

  const event: TranscriptEvent = {
    uuid: `${LOCAL_INITIAL_USER_PREFIX}${cryptoRandomId()}`,
    parentUuid: null,
    timestamp: new Date().toISOString(),
    kind: 'user',
    role: 'user',
    isMeta: false,
    isSidechain: false,
    model: null,
    content: [
      ...(prompt ? [{ type: 'text' as const, text: prompt }] : []),
      ...attachments
        .filter(attachment => attachment.mimeType.startsWith('image/'))
        .map(attachment => ({
          type: 'image' as const,
          source: {
            type: 'base64',
            media_type: attachment.mimeType,
            data: attachment.content,
          },
        })),
    ],
    parentToolUseId: null,
    systemSubtype: null,
  }
  agentEvents.unshift(event)
  session.events.unshift(event)
}

async function loadDraft(localId: string): Promise<{ text: string; attachments: Attachment[] }> {
  try {
    return await window.agentkeeper.drafts.get(localId)
  } catch {
    return { text: '', attachments: [] }
  }
}

interface TokenStats {
  tokens: number
  costUsd: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
  inputCostUsd: number
  outputCostUsd: number
  cacheReadCostUsd: number
  cacheCreationCostUsd: number
}

async function notifySession(session: Pick<Session, 'localId' | 'projectPath'>, title: string, reason: NotificationReason) {
  const settings = await window.agentkeeper.settings.get()
  const pref = settings.notifications ?? 'all'
  if (pref === 'disabled' || (settings.notificationAttentionOnly && !needsAttention(reason))) return
  if (isMuted(settings.notificationMutes, session)) return

  if (pref === 'sound-only' || pref === 'all') {
    playNotificationSound(settings.notificationSound ?? 'chime')
  }

  if (pref === 'toast') {
    toast(t(`native.notification.${reason}`), {
      description: title,
      action: {
        label: t('sessions.store.open'),
        onClick: () => { void router.push(`/sessions/${session.localId}`) },
      },
      duration: 8000,
    })
    return
  }

  if (pref === 'all' || pref === 'notification-only') {
    const silent = pref === 'all'
    await window.agentkeeper.notifications?.trigger(session.localId, title, reason, silent)
  }
}

export const useSessionStore = defineStore('sessions', () => {
  const runtimes = useRuntimesStore()

  // Per-session token/cost accumulator — keyed by sessionLocalId.
  const sessionTokens = reactive<Record<string, TokenStats>>({})

  // Per-agent token/cost accumulator — keyed by agentLocalId.
  const agentTokens = reactive<Record<string, TokenStats>>({})

  // Per-session assistant-turn counter — incremented on each onStats (one per turn).
  const sessionTurns = reactive<Record<string, number>>({})

  // In-progress token count for the currently executing SDK run — keyed by agentLocalId.
  const sessionRunTokens = reactive<Record<string, number>>({})

  // Real-time output token estimate built from content_block_delta text chunks.
  const sessionOutputEstimates = reactive<Record<string, number>>({})

  function saveStats(sessionId: string, tokens: number, costUsd: number, turns: number, inProgress: number) {
    // A server that just dropped keeps its own totals; the next load picks them up.
    void window.agentkeeper.stats.upsert(sessionId, tokens, costUsd, turns, inProgress).catch(() => {})
  }

  // One-time migration: export localStorage stok/sturn/srun to the local runtime's SQLite
  async function importLegacyStats() {
      const alreadyImported = localStorage.getItem('agentkeeper:statsImported')
      if (!alreadyImported) {
        const toImport: Array<{
          sessionLocalId: string; totalTokens: number; totalCostUsd: number;
          turnCount: number; inProgressTokens: number;
          inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number;
          inputCostUsd: number; outputCostUsd: number; cacheReadCostUsd: number; cacheCreationCostUsd: number
        }> = []
        for (const key of Object.keys(localStorage)) {
          if (!key.startsWith('agentkeeper:stok:')) continue
          const id = key.slice('agentkeeper:stok:'.length)
          try {
            const raw = localStorage.getItem(key)
            if (!raw) continue
            const data = JSON.parse(raw) as Record<string, unknown>
            const tokens = typeof data['tokens'] === 'number' ? data['tokens'] : 0
            const costUsd = typeof data['costUsd'] === 'number' ? data['costUsd'] : 0
            const turnRaw = localStorage.getItem(`agentkeeper:sturn:${id}`)
            const turnCount = turnRaw !== null ? parseInt(turnRaw, 10) : 0
            toImport.push({ sessionLocalId: runtimeRef(LOCAL_RUNTIME_ID, id), totalTokens: tokens, totalCostUsd: costUsd, turnCount: isNaN(turnCount) ? 0 : turnCount, inProgressTokens: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, inputCostUsd: 0, outputCostUsd: 0, cacheReadCostUsd: 0, cacheCreationCostUsd: 0 })
          } catch { /* ignore corrupt entries */ }
        }
        if (toImport.length > 0) {
          await window.agentkeeper.stats.importLegacy(LOCAL_RUNTIME_ID, toImport)
        }
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith('agentkeeper:stok:') || key.startsWith('agentkeeper:sturn:') || key.startsWith('agentkeeper:srun:')) {
            localStorage.removeItem(key)
          }
        }
        localStorage.setItem('agentkeeper:statsImported', '1')
      }

  }

  async function loadStats(runtimeId: RuntimeId) {
    try {
      if (runtimeId === LOCAL_RUNTIME_ID) await importLegacyStats()
      const rows = await queryClient.fetchQuery({
        queryKey: queryKeys.stats.all(runtimeId),
        queryFn: () => window.agentkeeper.stats.getAll(runtimeId),
        staleTime: 60_000,
      })
      for (const row of rows) {
        if (row.totalTokens > 0 || row.totalCostUsd > 0) {
          sessionTokens[row.sessionLocalId] = {
            tokens: row.totalTokens,
            costUsd: row.totalCostUsd,
            inputTokens: row.inputTokens,
            outputTokens: row.outputTokens,
            cacheReadTokens: row.cacheReadTokens,
            cacheCreationTokens: row.cacheCreationTokens,
            inputCostUsd: row.inputCostUsd,
            outputCostUsd: row.outputCostUsd,
            cacheReadCostUsd: row.cacheReadCostUsd,
            cacheCreationCostUsd: row.cacheCreationCostUsd,
          }
        }
        if (row.turnCount > 0) sessionTurns[row.sessionLocalId] = row.turnCount
        if (row.inProgressTokens > 0) sessionRunTokens[row.sessionLocalId] = row.inProgressTokens
      }
    } catch { /* non-fatal — UI will populate once onStats fires */ }
  }

  function notificationTitle(s: LiveSession): string {
    return [s.title ?? displayPath(s.localId), runtimes.machineOf(s.localId)].filter(Boolean).join(' · ')
  }

  // Authoritative counts pushed from main at the end of each query turn.
  const countsByRuntime = reactive<Record<RuntimeId, { agents: number; sessions: number }>>({})
  const activeAgentCount = computed(() => Object.values(countsByRuntime).reduce((sum, c) => sum + c.agents, 0))
  const runningSessionCount = computed(() => Object.values(countsByRuntime).reduce((sum, c) => sum + c.sessions, 0))

  // reactive() dict so sub-property mutations trigger updates
  const sessions = reactive<Record<string, LiveSession>>({})
  const agencyCapacities = reactive<Record<string, Record<string, AgencyRoleCapacity>>>({})
  // Follows the open route through focus(). Starting or loading a session must not set it: that
  // can finish after the user has moved on, and changing it empties the transcript they are reading.
  const currentLiveId = ref<string | null>(null)
  /** Agents stopped by a plan usage limit. Key = agentLocalId. */
  const usageLimitHolds = reactive<Record<string, UsageLimitHold>>({})

  function applyUsageLimitHold(sessionId: string, agentLocalId: string, hold: UsageLimitHold | null) {
    if (hold) {
      usageLimitHolds[agentLocalId] = hold
      return
    }
    if (!usageLimitHolds[agentLocalId]) return
    delete usageLimitHolds[agentLocalId]
    // The banner replaced the limit error; once nothing in the session is
    // held, that error is stale (the agent resumed or the user moved on).
    const s = sessions[sessionId]
    if (s && !Object.values(usageLimitHolds).some((h) => h.sessionId === sessionId)) s.error = null
  }

  function usageLimitHoldsFor(sessionId: string): UsageLimitHold[] {
    return Object.values(usageLimitHolds).filter((h) => h.sessionId === sessionId)
  }

  const alerts = createSessionAlerts({
    session(id) {
      const s = sessions[id]
      return s ? { status: s.status, limited: usageLimitHoldsFor(id).length > 0, agency: s.agents.length > 1, lastUserMessageAt: s.lastUserMessageAt } : null
    },
    listApprovals: async (id) => (await window.agentkeeper.approvals.list(runtimeOf(id), { sessionLocalId: id })).map(({ id, request }) => ({
      id, questionId: isQuestionTool(request.toolName) && !request.subagent ? request.id : null,
    })),
    waiting(id, on) {
      const s = sessions[id]
      if (s) s.awaitsAnswer = on
    },
    deliver(id, reason) {
      const s = sessions[id]
      if (s) void notifySession(s, notificationTitle(s), reason)
    },
  })
  onScopeDispose(window.agentkeeper.approvals.onChanged(({ sessionLocalId, approvalId, status }) => {
    alerts.approval(sessionLocalId, approvalId, status === 'pending')
  }))

  /** A draft keeps the choice for launch; a started session hears about it on its next turn. */
  async function setResponseLanguage(id: string, language: ResponseLanguage) {
    const session = sessions[id]
    if (!session) return
    if (!session.isDraft) await window.agentkeeper.sessions.setResponseLanguage(id, language)
    session.responseLanguage = language
  }

  async function setUsageLimitAutoContinue(agentLocalId: string, enabled: boolean) {
    const hold = await window.agentkeeper.sessions.setUsageLimitAutoContinue(agentLocalId, enabled)
    const existing = usageLimitHolds[agentLocalId]
    if (existing) applyUsageLimitHold(existing.sessionId, agentLocalId, hold)
  }

  async function continueAfterUsageLimit(agentLocalId: string) {
    await window.agentkeeper.sessions.continueAfterUsageLimit(agentLocalId)
  }

  async function loadUsageLimitHolds(runtimeId: RuntimeId) {
    const holds = await window.agentkeeper.sessions.listUsageLimitHolds(runtimeId).catch(() => null)
    if (!holds) return
    for (const id of Object.keys(usageLimitHolds)) if (runtimeOf(id) === runtimeId) delete usageLimitHolds[id]
    for (const hold of holds) usageLimitHolds[hold.agentLocalId] = hold
  }

  // Buffer for status/event payloads that arrive before the session is
  // registered in the store.
  const buffered = reactive<
    Record<
      string,
      {
        events: Array<{ agentLocalId: string | null; event: TranscriptEvent }>
        status: LiveSessionStatus | null
        sdkSessionId: string | null
        agentLocalId: string | null
        error: string | null
      }
    >
  >({})

  function ensureBuffer(id: string) {
    if (!buffered[id]) {
      buffered[id] = {
        events: [],
        status: null,
        sdkSessionId: null,
        agentLocalId: null,
        error: null,
      }
    }
    return buffered[id]!
  }

  function flushBuffer(id: string) {
    const buf = buffered[id]
    const s = sessions[id]
    if (!buf || !s) return
    for (const { agentLocalId, event } of buf.events) {
      s.events.push(event)
      const aId = agentLocalId ?? id
      if (!s.agentEvents[aId]) s.agentEvents[aId] = []
      s.agentEvents[aId]!.push(event)
    }
    if (buf.status) s.status = buf.status
    if (buf.sdkSessionId && buf.agentLocalId) {
      const agent = s.agents.find(a => a.localId === buf.agentLocalId)
      if (agent) agent.sdkSessionId = buf.sdkSessionId!
    }
    if (buf.error) s.error = buf.error
    delete buffered[id]
  }

  const liveList = computed(() =>
    Object.values(sessions).sort(
      (a, b) => (b.lastUserMessageAt ?? b.startedAt) - (a.lastUserMessageAt ?? a.startedAt),
    ),
  )

  const currentSession = computed(() =>
    currentLiveId.value ? (sessions[currentLiveId.value] ?? null) : null,
  )

  function getSession(id: string): LiveSession | null {
    return sessions[id] ?? null
  }

  async function start(
    params: StartSessionParams & {
      projectPath: string
      branch?: string | null
      roleName?: string | null
    },
  ): Promise<string> {
    const plain = plainParams(params) as StartSessionParams & {
      projectPath: string
      branch?: string | null
      roleName?: string | null
    }
    const localId = plain.localId ?? newSessionRef(runtimeOf(plain.projectPath))
    const now = Date.now()

    sessions[localId] = {
      localId,
      projectPath: plain.projectPath,
      worktreePath: plain.worktreePath ?? null,
      branch: plain.branch ?? null,
      agencyName: null,
      agencyId: null,
      agencyScope: null,
      initialPrompt: plain.initialPrompt,
      agencyPrompt: null,
      title: null,
      model: plain.model ?? null,
      harnessId: plain.harnessId,
      effort: plain.effort ?? null,
      permissionMode: plain.permissionMode ?? null,
      status: 'starting',
      events: [],
      agentEvents: { [localId]: [] },
      agents: [{
        localId,
        sessionLocalId: localId,
        sdkSessionId: null,
        roleId: plain.roleId ?? null,
        roleName: (plain as { roleName?: string | null }).roleName ?? null,
        roleInstanceIndex: plain.roleInstanceIndex ?? null,
        initialPrompt: plain.initialPrompt,
        isEntryPoint: true,
        status: 'starting',
        startedAt: now,
        lastActivityAt: now,
      }],
      error: null,
      startedAt: now,
      lastActivityAt: now,
      lastUserMessageAt: null,
      interruptedAt: null,
      currentTurnStartedAt: null,
      currentTurnEndedAt: null,
      workItem: plain.workItem ?? null,
      planState: null,
      isDraft: false,
      draftConfig: null,
      draftMessage: '',
      draftAttachments: [],
    }
    void loadDraft(localId).then((d) => {
      const s = sessions[localId]
      if (!s) return
      if (d.text) s.draftMessage = d.text
      if (d.attachments.length > 0) s.draftAttachments = d.attachments
    })
    flushBuffer(localId)

    try {
      const { branch: _branch, roleName: _roleName, ...startArgs } = plain
      await window.agentkeeper.sessions.start({ ...startArgs, localId })
      ensureInitialUserEvent(sessions[localId]!, localId, plain.initialPrompt, plain.initialAttachments)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      sessions[localId]!.status = 'error'
      sessions[localId]!.error = message
      throw err
    }
    return localId
  }

  async function send(id: string, text: string, attachments?: Attachment[]): Promise<void> {
    const s = sessions[id]
    if (!s) throw new Error(t('sessions.store.notFound', { id }))
    // Speaking up interrupts the reader, as it would a person reading aloud.
    player.stop()
    try {
      await window.agentkeeper.sessions.sendInput(id, text, attachments)
      s.error = null
      s.interruptedAt = null
      s.lastActivityAt = Date.now()
      s.lastUserMessageAt = Date.now()
    } catch (err) {
      s.error = err instanceof Error ? err.message : String(err)
      throw err
    }
  }

  async function steer(id: string, text: string, attachments?: Attachment[]): Promise<void> {
    const s = sessions[id]
    if (!s) throw new Error(t('sessions.store.notFound', { id }))
    player.stop()
    try {
      await window.agentkeeper.sessions.steerInput(id, text, attachments)
      s.error = null
      s.interruptedAt = null
      s.lastActivityAt = Date.now()
      s.lastUserMessageAt = Date.now()
    } catch (err) {
      s.error = err instanceof Error ? err.message : String(err)
      throw err
    }
  }

  async function interrupt(id: string): Promise<void> {
    const s = sessions[id]
    if (!s) return
    try {
      const didInterrupt = await window.agentkeeper.sessions.interrupt(id)
      if (didInterrupt) {
        s.interruptedAt = Date.now()
        const entry: TranscriptEvent = {
          uuid: crypto.randomUUID(),
          parentUuid: null,
          timestamp: new Date().toISOString(),
          kind: 'system',
          role: 'system',
          isMeta: false,
          isSidechain: false,
          model: null,
          content: [{ type: 'text', text: t('sessions.store.interrupted') }],
          parentToolUseId: null,
          systemSubtype: 'interrupted',
        }
        s.events.push(entry)
        const entryAgent = s.agents.find(a => a.isEntryPoint) ?? s.agents[0]
        if (entryAgent) {
          if (!s.agentEvents[entryAgent.localId]) s.agentEvents[entryAgent.localId] = []
          s.agentEvents[entryAgent.localId]!.push(entry)
        }
      }
    } catch (err) {
      s.error = err instanceof Error ? err.message : String(err)
    }
  }

  async function terminate(id: string): Promise<void> {
    const s = sessions[id]
    if (!s) return
    try {
      await window.agentkeeper.sessions.terminate(id)
    } catch (err) {
      s.error = err instanceof Error ? err.message : String(err)
    }
  }

  function dismiss(id: string): void {
    const s = sessions[id]
    if (s) {
      for (const agent of s.agents) {
        delete agentTokens[agent.localId]
        delete sessionRunTokens[agent.localId]
        delete sessionOutputEstimates[agent.localId]
      }
    }
    delete sessions[id]
    alerts.forget(id)
    delete sessionTokens[id]
    delete sessionTurns[id]
    delete sessionRunTokens[id]
    delete sessionOutputEstimates[id]
    unsavedDrafts.delete(id)
    void window.agentkeeper.drafts.clear(id).catch(() => {})
    if (currentLiveId.value === id) currentLiveId.value = null
  }

  function focus(id: string): void {
    if (!sessions[id]) return
    currentLiveId.value = id
  }

  /**
   * Register an agent started outside the store (e.g. by the orchestrator
   * as part of an agency). Creates the session entry on first call; subsequent
   * calls for the same session just add agents.
   */
  function registerExternal(entry: {
    localId: string
    sessionLocalId: string
    projectPath: string | null
    worktreePath?: string | null
    branch?: string | null
    roleName?: string | null
    agencyName?: string | null
    agencyId?: string | null
    agencyScope?: string | null
    initialPrompt: string
    agencyPrompt?: string | null
    model?: string | null
    effort?: RoleEffort | null
    permissionMode?: PermissionMode | null
    workItem?: Session['workItem']
    isEntryPoint?: boolean
    roleId?: string | null
    roleInstanceIndex?: number | null
  }): void {
    const now = Date.now()
    // Create the session entry if this is the first agent for this session.
    if (!sessions[entry.sessionLocalId]) {
      sessions[entry.sessionLocalId] = {
        localId: entry.sessionLocalId,
        projectPath: entry.projectPath,
        worktreePath: entry.worktreePath ?? null,
        branch: entry.branch ?? null,
        agencyName: entry.agencyName ?? null,
        agencyId: entry.agencyId ?? null,
        agencyScope: (entry.agencyScope as LiveSession['agencyScope']) ?? null,
        initialPrompt: entry.agencyPrompt ?? entry.initialPrompt,
        agencyPrompt: entry.agencyPrompt ?? null,
        title: null,
        model: entry.model ?? null,
        effort: entry.effort ?? null,
        permissionMode: entry.permissionMode ?? null,
        status: 'starting',
        events: [],
        agentEvents: {},
        agents: [],
        error: null,
        startedAt: now,
        lastActivityAt: now,
        lastUserMessageAt: null,
        interruptedAt: null,
        currentTurnStartedAt: null,
        currentTurnEndedAt: null,
        workItem: entry.workItem ?? null,
        planState: null,
        isDraft: false,
        draftConfig: null,
        draftMessage: '',
        draftAttachments: [],
      }
      void loadDraft(entry.sessionLocalId).then((d) => {
        const s = sessions[entry.sessionLocalId]
        if (!s) return
        if (d.text) s.draftMessage = d.text
        if (d.attachments.length > 0) s.draftAttachments = d.attachments
      })
      flushBuffer(entry.sessionLocalId)
    }

    const s = sessions[entry.sessionLocalId]!
    if (!s.agents.find(a => a.localId === entry.localId)) {
      s.agents.push({
        localId: entry.localId,
        sessionLocalId: entry.sessionLocalId,
        sdkSessionId: null,
        roleId: entry.roleId ?? null,
        roleName: entry.roleName ?? null,
        roleInstanceIndex: entry.roleInstanceIndex ?? null,
        initialPrompt: entry.initialPrompt,
        isEntryPoint: entry.isEntryPoint ?? false,
        status: 'starting',
        startedAt: now,
        lastActivityAt: now,
      })
    }
    if (!s.agentEvents[entry.localId]) s.agentEvents[entry.localId] = []
  }

  function clearFocus(): void {
    currentLiveId.value = null
  }

  // Populate agentEvents from the JSONL file written by the SDK for a given agent run.
  // No-ops if events are already present (live streaming beat us to it).
  async function loadAgentTranscriptFromDisk(
    sessionLocalId: string,
    agentLocalId: string,
    projectPath: string | null,
    sdkSessionId: string | null,
  ): Promise<void> {
    const s = sessions[sessionLocalId]
    if (!s) return
    if ((s.agentEvents[agentLocalId]?.length ?? 0) > 0) return
    try {
      // The harness keys transcripts by the cwd it ran in, which is the
      // worktree when there is one — not the parent project.
      const agent = s.agents.find(a => a.localId === agentLocalId)
      const { events, cursor } = await readOlder(historyCursor({
        sdkSessionId, harnessId: agent?.harnessId ?? s.harnessId, transcriptHistory: agent?.transcriptHistory,
      }, s.worktreePath ?? projectPath))
      if (!events.length) return
      if ((agent?.isEntryPoint ?? agentLocalId === sessionLocalId) &&
        events.some((event, index) => hasSuccessfulFileEdit(event, events, index))) {
        latestSuccessfulEdit.value = { id: sessionLocalId, live: false }
      }
      // Re-check after async gap — live streaming may have populated by now.
      const s2 = sessions[sessionLocalId]
      if (!s2 || (s2.agentEvents[agentLocalId]?.length ?? 0) > 0) return
      if (!s2.agentEvents[agentLocalId]) s2.agentEvents[agentLocalId] = []
      s2.older ??= {}
      s2.older[agentLocalId] = cursor
      s2.agentEvents[agentLocalId].push(...events)
      s2.events.push(...events)
    } catch {
      // Non-fatal — JSONL may not exist for a session that never ran.
    }
  }

  async function prependHistory(id: string, agentId: string) {
    const session = sessions[id]
    const cursor = session?.older?.[agentId]
    if (!session || !cursor) return
    const page = await readOlder(cursor)
    if (sessions[id] !== session || session.older?.[agentId] !== cursor) return
    session.older[agentId] = page.cursor
    session.agentEvents[agentId]?.unshift(...page.events)
    session.events.unshift(...page.events)
  }

  function openPersisted(persisted: Session): string {
    const localId = persisted.localId
    if (!sessions[localId]) {
      sessions[localId] = {
        ...persisted,
        events: [],
        agentEvents: {},
        agents: [],
        error: null,
        agencyPrompt: null,
        interruptedAt: null,
        currentTurnStartedAt: null,
        currentTurnEndedAt: null,
        isDraft: false,
        draftConfig: null,
        draftMessage: '',
        draftAttachments: [],
      }
      void loadDraft(localId).then((d) => {
        const s = sessions[localId]
        if (!s) return
        if (d.text) s.draftMessage = d.text
        if (d.attachments.length > 0) s.draftAttachments = d.attachments
      })
      flushBuffer(localId)
      void window.agentkeeper.sessions.getAgents(localId).then((agentList) => {
        const s = sessions[localId]
        if (!s) return
        s.agents = agentList
        for (const a of agentList) {
          if (!s.agentEvents[a.localId]) s.agentEvents[a.localId] = []
          if (a.sdkSessionId || a.transcriptHistory) {
            void loadAgentTranscriptFromDisk(localId, a.localId, s.projectPath, a.sdkSessionId)
          }
        }
      })
    }
    return localId
  }

  function trackRunning(persisted: Session): void {
    const localId = persisted.localId
    if (sessions[localId]) return
    sessions[localId] = {
      ...persisted,
      events: [],
      agentEvents: {},
      agents: [],
      error: null,
      agencyPrompt: null,
      interruptedAt: null,
      currentTurnStartedAt: null,
      currentTurnEndedAt: null,
      isDraft: false,
      draftConfig: null,
      draftMessage: '',
      draftAttachments: [],
    }
    flushBuffer(localId)
    void window.agentkeeper.sessions.getAgents(localId).then((agentList) => {
      const s = sessions[localId]
      if (!s) return
      s.agents = agentList
      for (const a of agentList) {
        if (!s.agentEvents[a.localId]) s.agentEvents[a.localId] = []
        if (a.sdkSessionId || a.transcriptHistory) {
          void loadAgentTranscriptFromDisk(localId, a.localId, s.projectPath, a.sdkSessionId)
        }
      }
    })
  }

  function openHistorical(projectPath: string | null, summary: SessionSummary): string {
    const existing = Object.values(sessions).find(
      (s) => s.agents.some((a) => a.sdkSessionId === summary.id),
    )
    if (existing) {
      currentLiveId.value = existing.localId
      return existing.localId
    }

    const localId = newSessionRef(runtimeOf(summary.id))
    sessions[localId] = {
      localId,
      projectPath,
      worktreePath: null,
      historical: true,
      harnessId: summary.harnessId,
      branch: summary.gitBranch,
      agencyName: null,
      agencyId: null,
      agencyScope: null,
      initialPrompt: summary.firstUserMessage ?? '',
      agencyPrompt: null,
      title: null,
      model: summary.model,
      effort: null,
      permissionMode: null,
      status: 'idle',
      events: [],
      agentEvents: { [localId]: [] },
      agents: [{
        localId,
        sessionLocalId: localId,
        sdkSessionId: summary.id,
        harnessId: summary.harnessId,
        roleId: null,
        roleName: null,
        roleInstanceIndex: null,
        initialPrompt: summary.firstUserMessage ?? '',
        isEntryPoint: true,
        status: 'idle',
        startedAt: summary.startedAt,
        lastActivityAt: summary.lastActivityAt,
      }],
      error: null,
      startedAt: summary.startedAt,
      lastActivityAt: summary.lastActivityAt,
      lastUserMessageAt: null,
      interruptedAt: null,
      currentTurnStartedAt: null,
      currentTurnEndedAt: null,
      workItem: null,
      planState: null,
      isDraft: false,
      draftConfig: null,
      draftMessage: '',
      draftAttachments: [],
    }
    void loadAgentTranscriptFromDisk(localId, localId, projectPath, summary.id)
    currentLiveId.value = localId
    return localId
  }

  /** Compatibility shim — after migration there is one session row per agency, not N members. */
  function openPersistedAgency(memberSessions: Session[]): string {
    const session = memberSessions[0]
    if (!session) return ''
    return openPersisted(session)
  }

  async function resumeFromHistory(params: {
    sdkSessionId: string
    projectPath: string | null
    firstMessage: string
    model: string
    effort: RoleEffort
  }): Promise<string> {
    const localId = newSessionRef(runtimeOf(params.sdkSessionId))
    const now = Date.now()
    sessions[localId] = {
      localId,
      projectPath: params.projectPath,
      worktreePath: null,
      branch: null,
      agencyName: null,
      agencyId: null,
      agencyScope: null,
      initialPrompt: params.firstMessage || '(continued)',
      agencyPrompt: null,
      title: null,
      model: params.model,
      effort: params.effort,
      permissionMode: null,
      status: 'idle',
      events: [],
      agentEvents: { [localId]: [] },
      agents: [{
        localId,
        sessionLocalId: localId,
        sdkSessionId: params.sdkSessionId,
        roleId: null,
        roleName: null,
        roleInstanceIndex: null,
        initialPrompt: params.firstMessage || '(continued)',
        isEntryPoint: true,
        status: 'idle',
        startedAt: now,
        lastActivityAt: now,
      }],
      error: null,
      startedAt: now,
      lastActivityAt: now,
      lastUserMessageAt: null,
      interruptedAt: null,
      currentTurnStartedAt: null,
      currentTurnEndedAt: null,
      workItem: null,
      planState: null,
      isDraft: false,
      draftConfig: null,
      draftMessage: '',
      draftAttachments: [],
    }
    // Load the prior run's transcript before the new SDK run starts streaming.
    await loadAgentTranscriptFromDisk(localId, localId, params.projectPath, params.sdkSessionId)
    currentLiveId.value = localId
    flushBuffer(localId)

    try {
      await window.agentkeeper.sessions.start({
        localId,
        projectPath: params.projectPath,
        initialPrompt: params.firstMessage || '(continued)',
        model: params.model,
        effort: params.effort,
        resumeSdkSessionId: params.sdkSessionId,
      })
      await window.agentkeeper.sessions.sendInput(localId, params.firstMessage)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      sessions[localId]!.status = 'error'
      sessions[localId]!.error = message
    }
    return localId
  }

  // ─── Drafts ──────────────────────────────────────────────────────────────

  function createOrFocusDraft(params: {
    preparedWorktree?: { path: string; branch: string }
    forkPrompt?: string
    /** Where the session will run; the project's own runtime when it has one. */
    runtimeId: RuntimeId
    projectPath: string | null
    defaultModel: string
    defaultEffort: RoleEffort
    defaultUseWorktree: boolean
    defaultHarnessId?: string
    defaultMcpServerIds?: string[]
  }): string {
    const existing = Object.values(sessions).find(
      (s) => !params.forkPrompt && !s.worktreePath && s.isDraft && s.projectPath === params.projectPath && runtimeOf(s.localId) === params.runtimeId,
    )
    if (existing) {
      // An untouched branch is only a snapshot of the checkout at the time the
      // draft was first opened. Resolve it again when the draft is focused so
      // an external rename/delete cannot leave the project shortcut pointing
      // at a stale ref. Explicit picker selections are preserved.
      if (existing.draftConfig && !existing.draftConfig.branchTouched) {
        existing.draftConfig.branch = ''
      }
      return existing.localId
    }
    const localId = newSessionRef(params.runtimeId)
    sessions[localId] = {
      localId,
      projectPath: params.projectPath,
      worktreePath: null,
      branch: null,
      agencyName: null,
      agencyId: null,
      agencyScope: null,
      initialPrompt: '',
      agencyPrompt: null,
      title: null,
      model: params.defaultModel,
      harnessId: params.defaultHarnessId,
      effort: params.defaultEffort,
      // Null lets the main process apply the harness's own default mode.
      permissionMode: null,
      status: 'idle',
      events: [],
      agentEvents: {},
      agents: [],
      error: null,
      startedAt: Date.now(),
      lastActivityAt: Date.now(),
      lastUserMessageAt: null,
      interruptedAt: null,
      currentTurnStartedAt: null,
      currentTurnEndedAt: null,
      workItem: null,
      planState: null,
      isDraft: true,
      draftConfig: {
        agencyKey: '',
        roleId: '',
        useWorktree: params.defaultUseWorktree,
        branch: '',
        branchTouched: false,
        effortTouched: false,
        interactionMode: 'build',
        mcpServerIds: params.defaultMcpServerIds ?? [],
      },
      draftMessage: '',
      draftAttachments: [],
    }
    if (params.preparedWorktree) {
      const draft = sessions[localId]!
      draft.worktreePath = params.preparedWorktree.path
      draft.branch = params.preparedWorktree.branch
      draft.draftConfig!.useWorktree = true
      draft.draftConfig!.branch = params.preparedWorktree.branch
      draft.draftConfig!.branchTouched = true
    }
    if (params.forkPrompt) {
      setDraftMessage(localId, params.forkPrompt)
      return localId
    }
    void loadDraft(localId).then((d) => {
      const s = sessions[localId]
      if (!s) return
      if (d.text) s.draftMessage = d.text
      if (d.attachments.length > 0) s.draftAttachments = d.attachments
    })
    return localId
  }

  /** Points a draft at another project of the same runtime; it stays the same session. */
  function setDraftProject(localId: string, projectPath: string | null): void {
    const s = sessions[localId]
    if (!s?.isDraft) return
    s.projectPath = projectPath
    if (s.draftConfig) {
      s.draftConfig.branch = ''
      s.draftConfig.branchTouched = false
      if (isGeneralProject(projectPath)) s.draftConfig.useWorktree = false
    }
  }

  /**
   * A session belongs to one runtime, so on another one the draft continues as
   * a new session with that runtime's defaults. The caller dismisses the old
   * one once no view shows it.
   */
  function moveDraft(
    localId: string,
    target: { runtimeId: RuntimeId; projectPath: string | null },
    defaults: { model: string; harnessId?: string; effort: RoleEffort; useWorktree: boolean },
  ): string {
    const s = sessions[localId]
    if (!s?.isDraft) return localId
    const next = createOrFocusDraft({
      ...target,
      defaultModel: defaults.model,
      defaultHarnessId: defaults.harnessId,
      defaultEffort: defaults.effort,
      defaultUseWorktree: defaults.useWorktree && !isGeneralProject(target.projectPath),
    })
    const moved = sessions[next]!
    if (s.draftMessage || s.draftAttachments.length) setDraftMessage(next, s.draftMessage, [...s.draftAttachments])
    moved.responseLanguage = s.responseLanguage
    if (moved.draftConfig && s.draftConfig) moved.draftConfig.interactionMode = s.draftConfig.interactionMode
    currentLiveId.value = next
    return next
  }

  // Text typed while a server is away is kept here and saved when it returns.
  const unsavedDrafts = new Set<string>()

  async function saveDraft(localId: string): Promise<void> {
    const s = sessions[localId]
    if (!s) return
    try {
      // The attachments of a reactive session cannot cross the IPC boundary as they are.
      await window.agentkeeper.drafts.set(localId, s.draftMessage, s.draftAttachments.map((attachment) => ({ ...toRaw(attachment) })))
      unsavedDrafts.delete(localId)
    } catch {
      unsavedDrafts.add(localId)
    }
  }

  function setDraftMessage(localId: string, text: string, attachments: Attachment[] = []): void {
    const s = sessions[localId]
    if (!s) return
    s.draftMessage = text
    s.draftAttachments = attachments
    void saveDraft(localId)
  }

  /** Clears a draft once it was sent, unless it was edited while the send was in flight. */
  function clearSentDraft(localId: string, text: string, attachments: Attachment[] = []): void {
    const s = sessions[localId]
    if (!s || !samePayload({ text: s.draftMessage, attachments: s.draftAttachments }, { text, attachments })) return
    setDraftMessage(localId, '')
  }

  /**
   * Promote a draft into a live session by sending its first message.
   * For agency drafts: dismisses the draft and registers the agency session.
   * For plain drafts: updates the same entry in-place and starts the SDK session.
   */
  async function promoteDraft(
    localId: string,
    prompt: string,
    ctx: { roles: Role[]; agencies: Agency[] },
    attachments?: Attachment[],
  ): Promise<string> {
    const draft = sessions[localId]
    if (!draft || !draft.isDraft || !draft.draftConfig) {
      throw new Error(t('sessions.store.notDraft'))
    }
    player.stop()
    const cfg = draft.draftConfig
    // `plan` is a generic request; main maps it to the harness's plan mode.
    const launchPermissionMode: PermissionMode | undefined = cfg.interactionMode === 'plan'
      ? 'plan'
      : (draft.permissionMode ?? undefined)
    const projectPath = draft.projectPath
    const trimmedPrompt = prompt.trim()

    // Branch browsing is draft-only state. Mutate the checkout only when the
    // user actually launches, and leave the draft intact on every soft reject.
    if (draft.worktreePath && cfg.agencyKey) throw new Error(t('sessions.continuity.soloOnly'))
    if (!draft.worktreePath && !cfg.useWorktree && cfg.branch.trim() && !isGeneralProject(projectPath)) {
      const switchResult = await window.agentkeeper.git.switchBranch(projectPath, cfg.branch.trim())
      if (!switchResult.ok) {
        const reason = switchResult.blocked === 'dirty'
          ? t('sessions.store.dirtyTree')
          : switchResult.blocked === 'live-session'
            ? t('sessions.store.sessionRunning')
            : switchResult.reason
        throw new Error(t('sessions.store.switchFailed', { branch: cfg.branch.trim(), reason }))
      }
    }

    if (cfg.agencyKey) {
      const agency = ctx.agencies.find((a) => `${a.scope}:${a.id}` === cfg.agencyKey)
      if (!agency) throw new Error(t('sessions.store.agencyNotFound'))
      const instance = await window.agentkeeper.agencies.start({
        projectPath: scopeRef(runtimeOf(localId), projectPath),
        agencyId: agency.id,
        agencyScope: agency.scope,
        initialPrompt: trimmedPrompt,
        ...(attachments && attachments.length > 0 ? { initialAttachments: attachments } : {}),
        useWorktree: cfg.useWorktree && !isGeneralProject(projectPath),
        ...(cfg.useWorktree && cfg.branch.trim() && !isGeneralProject(projectPath)
          ? { baseBranch: cfg.branch.trim() }
          : {}),
        ...(draft.model ? { model: draft.model } : {}),
        ...(draft.harnessId ? { harnessId: draft.harnessId } : {}),
        ...(draft.responseLanguage ? { responseLanguage: draft.responseLanguage } : {}),
      })
      delete sessions[localId]
      unsavedDrafts.delete(localId)
      void window.agentkeeper.drafts.clear(localId).catch(() => {})
      for (const s of instance.sessions) {
        registerExternal({
          localId: s.localId,
          sessionLocalId: s.sessionLocalId,
          projectPath: instance.projectPath,
          worktreePath: instance.worktreePath,
          branch: instance.branch,
          roleName: s.roleName,
          roleId: s.roleId,
          agencyName: instance.agencyName,
          initialPrompt: s.isEntryPoint ? trimmedPrompt : '(awaiting peers)',
          agencyPrompt: trimmedPrompt,
          model: s.model ?? draft.model,
          isEntryPoint: s.isEntryPoint,
        })
      }
      const agencySession = sessions[instance.instanceId]
      if (agencySession && instance.generatedTitle) agencySession.title = instance.generatedTitle
      if (agencySession && draft.responseLanguage) agencySession.responseLanguage = draft.responseLanguage
      const entryAgent = agencySession?.agents.find(agent => agent.isEntryPoint)
      if (agencySession && entryAgent) {
        ensureInitialUserEvent(agencySession, entryAgent.localId, trimmedPrompt, attachments)
      }
      // Sync agent statuses from DB — broadcasts may arrive before registerExternal runs
      void window.agentkeeper.sessions.getAgents(instance.instanceId).then((agentList) => {
        const s = sessions[instance.instanceId]
        if (!s) return
        for (const db of agentList) {
          const mem = s.agents.find(a => a.localId === db.localId)
          if (!mem) continue
          if (mem.status === 'starting' && db.status !== 'starting') {
            mem.status = db.status
          }
          if (db.sdkSessionId && !mem.sdkSessionId) mem.sdkSessionId = db.sdkSessionId
        }
        const rollup = computeSessionStatus(s.agents)
        if (s.status !== rollup) s.status = rollup
      })
      // Focus the session UUID (not an individual agent UUID)
      if (currentLiveId.value === localId) currentLiveId.value = instance.instanceId
      return instance.instanceId
    }

    let worktreePath = draft.worktreePath ?? undefined
    let branch = draft.branch ?? undefined
    let generatedTitle: string | undefined
    // General chats have no project — never spin up a worktree for them.
    if (!worktreePath && cfg.useWorktree && cfg.branch.trim() && !isGeneralProject(projectPath)) {
      const wt = await window.agentkeeper.worktrees.create(projectPath, {
        baseRef: cfg.branch.trim(),
        sessionPrompt: trimmedPrompt,
        harnessId: draft.harnessId ?? undefined,
      })
      generatedTitle = wt.generatedTitle
      worktreePath = wt.path
      branch = wt.branch
    }

    const role = cfg.roleId ? (ctx.roles.find((r) => r.id === cfg.roleId) ?? null) : null

    // Starting a session emits status/transcript events before its IPC promise
    // resolves. Keep enough draft state to roll the promotion back if that
    // promise rejects, so an immediate launch error remains retryable.
    const previous = {
      isDraft: draft.isDraft,
      draftConfig: draft.draftConfig,
      worktreePath: draft.worktreePath,
      branch: draft.branch,
      initialPrompt: draft.initialPrompt,
      status: draft.status,
      lastActivityAt: draft.lastActivityAt,
      error: draft.error,
      agents: [...draft.agents],
      events: [...draft.events],
      agentEvents: Object.fromEntries(
        Object.entries(draft.agentEvents).map(([id, events]) => [id, [...events]]),
      ),
    }

    draft.isDraft = false
    draft.draftConfig = null
    draft.worktreePath = worktreePath ?? null
    draft.branch = branch ?? null
    draft.initialPrompt = stripSessionNote(trimmedPrompt)
    draft.status = 'starting'
    const now = Date.now()
    draft.lastActivityAt = now
    // Ensure the solo agent entry exists (draft sessions start with agents: []).
    let soloAgent = draft.agents[0]
    if (!soloAgent) {
      soloAgent = {
        localId,
        sessionLocalId: localId,
        sdkSessionId: null,
        roleId: role?.id ?? null,
        roleName: role?.name ?? null,
        roleInstanceIndex: null,
        initialPrompt: trimmedPrompt,
        isEntryPoint: true,
        status: 'starting',
        startedAt: now,
        lastActivityAt: now,
      }
      draft.agents.push(soloAgent)
      if (!draft.agentEvents[localId]) draft.agentEvents[localId] = []
    } else {
      soloAgent.initialPrompt = trimmedPrompt
      if (role) {
        soloAgent.roleId = role.id
        soloAgent.roleName = role.name
      }
    }

    const startArgs: StartSessionParams = {
      localId,
      generatedTitle,
      projectPath,
      ...(worktreePath ? { worktreePath } : {}),
      ...(role?.systemPrompt ? { systemPromptAppend: role.systemPrompt } : {}),
      initialPrompt: trimmedPrompt,
      ...(draft.model ? { model: draft.model } : {}),
      ...(draft.harnessId ? { harnessId: draft.harnessId } : {}),
      ...(draft.effort ? { effort: draft.effort } : {}),
      ...(launchPermissionMode ? { permissionMode: launchPermissionMode } : {}),
      ...(role?.name ? { roleName: role.name } : {}),
      ...(attachments && attachments.length > 0 ? { initialAttachments: attachments } : {}),
      ...(cfg.mcpServerIds.length > 0 ? { mcpServerIds: cfg.mcpServerIds } : {}),
      ...(draft.responseLanguage ? { responseLanguage: draft.responseLanguage } : {}),
    }

    try {
      await window.agentkeeper.sessions.start(plainParams(startArgs))
      if (generatedTitle) draft.title = generatedTitle
      draft.error = null
      ensureInitialUserEvent(draft, soloAgent.localId, trimmedPrompt, attachments)
    } catch (err) {
      draft.isDraft = previous.isDraft
      draft.draftConfig = previous.draftConfig
      draft.worktreePath = previous.worktreePath
      draft.branch = previous.branch
      draft.initialPrompt = previous.initialPrompt
      draft.status = previous.status
      draft.lastActivityAt = previous.lastActivityAt
      draft.error = previous.error
      draft.agents.splice(0, draft.agents.length, ...previous.agents)
      draft.events.splice(0, draft.events.length, ...previous.events)
      for (const id of Object.keys(draft.agentEvents)) delete draft.agentEvents[id]
      Object.assign(draft.agentEvents, previous.agentEvents)
      throw err
    }
    return localId
  }

  // ─── Derived state for global Sessions page ──────────────────────────────

  const visibleSessions = computed<LiveSession[]>(() =>
    Object.values(sessions)
      .filter(s => !s.isDraft)
      .sort((a, b) => (b.lastUserMessageAt ?? b.startedAt) - (a.lastUserMessageAt ?? a.startedAt)),
  )

  const statusCounts = computed(() => {
    const counts = { running: 0, blocked: 0, idle: 0 }
    for (const s of visibleSessions.value) {
      if (s.status === 'running' || s.status === 'starting') counts.running++
      else if (s.status === 'blocked') counts.blocked++
      else counts.idle++
    }
    return counts
  })

  function subAgentCount(session: LiveSession): number {
    return session.agents.length || 1
  }

  // ─── IPC subscriptions — set up once ───────────────────────────────────

  // Tracks the index of the current partial assistant event per agentLocalId.
  const streamingPartials: Record<string, number> = {}
  const latestSuccessfulEdit = ref<{ id: string; live: boolean }>()
  const latestSubagentLaunch = ref<{ sessionId: string }>()

  function followQuestions(s: LiveSession, event: TranscriptEvent, synthetic = false) {
    if (event.kind === 'user' && !synthetic && !event.content.some((block) => block.type === 'tool_result')) alerts.replied(s.localId)
    // Anything that arrives while the session is not working is history.
    if (s.status !== 'running' && s.status !== 'starting' && s.status !== 'blocked') return
    for (const block of event.content) {
      if (block.type === 'tool_use' && isQuestionTool(block.name)) alerts.question(s.localId, block.id)
      else if (block.type === 'tool_result') alerts.returned(s.localId, block.tool_use_id)
    }
  }

  function reportFileEdit(id: string, event: TranscriptEvent, earlier: readonly TranscriptEvent[]) {
    if (hasSuccessfulFileEdit(event, earlier)) latestSuccessfulEdit.value = { id, live: true }
  }

  window.agentkeeper.sessions.onEvent((payload) => {
    const raw = payload.message as Record<string, unknown>
    // agentLocalId in event; fall back to sessionId for solo sessions
    const agentKey = payload.agentLocalId ?? payload.sessionId
    const sessionId = payload.sessionId
    const entry = sessions[sessionId]?.agents.find(agent => agent.isEntryPoint)
    const mainAgent = entry ? entry.localId === agentKey : (payload.isEntryPoint ?? agentKey === sessionId)

    // ── Streaming partial path ──────────────────────────────────────────────
    if (raw['type'] === 'stream_event') {
      const s = sessions[sessionId]
      if (!s) return

      if (!s.agentEvents[agentKey]) s.agentEvents[agentKey] = []
      const agentEvts = s.agentEvents[agentKey]!

      const event = raw['event'] as Record<string, unknown> | undefined
      if (!event) return

      const providerEvent = harnessStreamToTranscriptEvent(raw)
      if (providerEvent) {
        if (mergeThinkingChunk(raw['provider'], agentEvts[agentEvts.length - 1], providerEvent)) {
          s.lastActivityAt = Date.now()
          return
        }
        const existing = agentEvts.findIndex((entry) => entry.uuid === providerEvent.uuid)
        if (existing >= 0) {
          const previous = agentEvts[existing]!
          const previousUses = previous.content.filter(block => block.type === 'tool_use')
          if (providerEvent.content.every(block => block.type === 'tool_result')) {
            providerEvent.content = [...previousUses, ...providerEvent.content]
          } else {
            for (const use of providerEvent.content) {
              if (use.type === 'tool_use') use.toolKind ??= previousUses.find(block => block.id === use.id)?.toolKind
            }
          }
          stampCompletion(previous, providerEvent)
          agentEvts.splice(existing, 1, providerEvent)
          const globalIndex = s.events.indexOf(previous)
          if (globalIndex >= 0) s.events.splice(globalIndex, 1, providerEvent)
        } else {
          agentEvts.push(providerEvent)
          s.events.push(providerEvent)
        }
        if (mainAgent && typeof raw['parent_tool_use_id'] !== 'string') {
          reportFileEdit(sessionId, providerEvent, agentEvts)
          followQuestions(s, providerEvent)
        }
        s.lastActivityAt = Date.now()
        return
      }

      switch (event['type']) {
        case 'message_start': {
          const partial: TranscriptEvent = {
            uuid: typeof raw['uuid'] === 'string' ? raw['uuid'] : crypto.randomUUID(),
            parentUuid: null,
            timestamp: new Date().toISOString(),
            kind: 'assistant',
            role: 'assistant',
            isMeta: false,
            isSidechain: typeof raw['parent_tool_use_id'] === 'string',
            model: (() => {
              const msg = event['message'] as Record<string, unknown> | undefined
              return typeof msg?.['model'] === 'string' ? msg['model'] : null
            })(),
            content: [],
            parentToolUseId: typeof raw['parent_tool_use_id'] === 'string'
              ? raw['parent_tool_use_id']
              : null,
            systemSubtype: null,
          }
          agentEvts.push(partial)
          s.events.push(partial)
          streamingPartials[agentKey] = agentEvts.length - 1
          s.lastActivityAt = Date.now()

          const startMsg = event['message'] as Record<string, unknown> | undefined
          const startUsage = startMsg?.['usage'] as Record<string, unknown> | undefined
          const inputTokens = (startUsage?.['input_tokens'] as number | undefined) ?? 0
          if (inputTokens > 0) {
            sessionRunTokens[agentKey] = (sessionRunTokens[agentKey] ?? 0) + inputTokens
            saveStats(
              sessionId,
              sessionTokens[sessionId]?.tokens ?? 0,
              sessionTokens[sessionId]?.costUsd ?? 0,
              sessionTurns[sessionId] ?? 0,
              sessionRunTokens[agentKey]!,
            )
          }
          sessionOutputEstimates[agentKey] = 0
          break
        }
        case 'message_delta': {
          const deltaUsage = event['usage'] as Record<string, unknown> | undefined
          const outputTokens = (deltaUsage?.['output_tokens'] as number | undefined) ?? 0
          if (outputTokens > 0) {
            sessionRunTokens[agentKey] = (sessionRunTokens[agentKey] ?? 0) + outputTokens
          }
          saveStats(
            sessionId,
            sessionTokens[sessionId]?.tokens ?? 0,
            sessionTokens[sessionId]?.costUsd ?? 0,
            sessionTurns[sessionId] ?? 0,
            sessionRunTokens[agentKey] ?? 0,
          )
          sessionOutputEstimates[agentKey] = 0
          break
        }
        case 'content_block_start': {
          const idx = streamingPartials[agentKey]
          if (idx === undefined) break
          const partial = agentEvts[idx]
          if (!partial) break
          const cb = event['content_block'] as Record<string, unknown> | undefined
          if (cb?.['type'] === 'text') {
            partial.content.push({ type: 'text', text: '' })
          }
          break
        }
        case 'content_block_delta': {
          const idx = streamingPartials[agentKey]
          if (idx === undefined) break
          const partial = agentEvts[idx]
          if (!partial) break
          const delta = event['delta'] as Record<string, unknown> | undefined
          if (delta?.['type'] === 'text_delta' && typeof delta['text'] === 'string') {
            for (let i = partial.content.length - 1; i >= 0; i--) {
              const blk = partial.content[i]
              if (blk && blk.type === 'text') {
                blk.text += delta['text']
                break
              }
            }
            s.lastActivityAt = Date.now()
            sessionOutputEstimates[agentKey] =
              (sessionOutputEstimates[agentKey] ?? 0) +
              Math.ceil(delta['text'].length / 4)
          }
          break
        }
      }
      return
    }

    // ── Complete message path ───────────────────────────────────────────────
    const normalizedEvent = sdkMessageToTranscriptEvent(payload.message)
    if (!normalizedEvent) return
    let evt: TranscriptEvent = isSubagentEvent(normalizedEvent) ? asSubagentEvent(normalizedEvent) : normalizedEvent

    // Reclassify non-human user messages so they don't render as "you" bubbles.
    // A subagent's prompt already was; this is the first message of a non-entry-point agent.
    if (
      evt.kind === 'user' &&
      evt.role === 'user' &&
      evt.content.length > 0 &&
      !evt.content.every((b) => b.type === 'tool_result')
    ) {
      const s = sessions[sessionId]
      const agent = s?.agents.find((a) => a.localId === agentKey)

      let shouldReclassify = false
      if (
        !evt.isSidechain &&
        s &&
        (agent
          ? !agent.isEntryPoint
          : // Agent roster may not be registered yet (agency startup race) —
            // trust the broadcast's own entry-point flag when present.
            payload.isEntryPoint !== undefined
            ? !payload.isEntryPoint
            : agentKey !== sessionId)
      ) {
        const prior = s.agentEvents[agentKey] ?? []
        shouldReclassify = !prior.some(
          (e) => e.kind === 'user' || e.systemSubtype === 'delegated-task',
        )
      }

      if (shouldReclassify) {
        evt = { ...evt, kind: 'system', role: 'system', systemSubtype: 'delegated-task' }
      }
    }

    const s = sessions[sessionId]
    if (s) {
      if (!s.agentEvents[agentKey]) s.agentEvents[agentKey] = []
      const agentEvts = s.agentEvents[agentKey]!
      if (mainAgent && !evt.isSidechain) followQuestions(s, evt, raw['isSynthetic'] === true)

      // If the initial broadcast arrived after promoteDraft's IPC promise, swap
      // it for the local fallback instead of rendering the opening prompt twice.
      if (evt.role === 'user') {
        const localInitialIdx = agentEvts.findIndex(event =>
          event.uuid.startsWith(LOCAL_INITIAL_USER_PREFIX) && eventText(event) === eventText(evt),
        )
        if (localInitialIdx >= 0) {
          const localInitial = agentEvts[localInitialIdx]!
          agentEvts.splice(localInitialIdx, 1, evt)
          const globalIdx = s.events.indexOf(localInitial)
          if (globalIdx >= 0) s.events.splice(globalIdx, 1, evt)
          s.lastActivityAt = Date.now()
          return
        }
      }

      const harness = evt.harnessId ?? s.agents.find((agent) => agent.localId === agentKey)?.harnessId ?? s.harnessId
      const newSubagent = (harness === 'claude-code' || harness === 'codex') && evt.role === 'assistant' && !evt.isSidechain
        && evt.content.some((block) => isNativeSubagentCall(block) && !agentEvts.some((prior) =>
          prior.content.some((previous) => previous.type === 'tool_use' && previous.id === block.id)))
      if (mainAgent) reportFileEdit(sessionId, evt, agentEvts)
      if (
        currentLiveId.value === sessionId &&
        evt.kind === 'assistant' &&
        !evt.isSidechain &&
        mainAgent
      ) {
        window.dispatchEvent(
          new CustomEvent('voice-reply', { detail: { session: sessionId, event: evt.uuid, chunks: speakable(evt) } }),
        )
      }
      const partialIdx = streamingPartials[agentKey]
      // A subagent can finish a message while the agent that started it is still writing one.
      if (partialIdx !== undefined && evt.role === 'assistant' && !evt.isSidechain) {
        agentEvts.splice(partialIdx, 1, evt)
        // Sync with s.events (find the partial by reference or index)
        const globalIdx = s.events.lastIndexOf(agentEvts[partialIdx] ?? evt)
        if (globalIdx >= 0) s.events.splice(globalIdx, 1, evt)
        else s.events.push(evt)
        delete streamingPartials[agentKey]
      } else {
        const existingIdx = agentEvts.findIndex((entry) => entry.uuid === evt.uuid)
        if (existingIdx >= 0) {
          const previous = agentEvts[existingIdx]!
          // Snapshot-based harnesses reuse an id as a tool advances from
          // running to completed. Preserve the original tool input when the
          // completion snapshot contains only its result.
          if (evt.content.every((block) => block.type === 'tool_result')) {
            const uses = previous.content.filter((block) => block.type === 'tool_use')
            if (uses.length) evt = { ...evt, content: [...uses, ...evt.content] }
          }
          agentEvts.splice(existingIdx, 1, evt)
          const globalIdx = s.events.indexOf(previous)
          if (globalIdx >= 0) s.events.splice(globalIdx, 1, evt)
        } else {
        agentEvts.push(evt)
        s.events.push(evt)
        }
      }
      s.lastActivityAt = Date.now()
      if (newSubagent) latestSubagentLaunch.value = { sessionId }
    } else {
      const events = ensureBuffer(sessionId).events
      if (mainAgent && evt.content.some(block => block.type === 'tool_result')) {
        reportFileEdit(sessionId, evt, events.filter(item => (item.agentLocalId ?? sessionId) === agentKey).map(item => item.event))
      }
      events.push({ agentLocalId: payload.agentLocalId ?? null, event: evt })
    }
  })

  window.agentkeeper.sessions.onStats((stats, runtimeId) => {
    countsByRuntime[runtimeId] = { agents: stats.activeSessionCount, sessions: stats.runningSessionCount }
    const u = stats.turnUsage
    const tokens = u.inputTokens + u.outputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens
    const costUsd = u.totalCostUsd
    if (tokens > 0 || costUsd > 0) {
      // Session-level accumulation
      if (!sessionTokens[u.sessionId]) {
        sessionTokens[u.sessionId] = { tokens: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, inputCostUsd: 0, outputCostUsd: 0, cacheReadCostUsd: 0, cacheCreationCostUsd: 0 }
      }
      sessionTokens[u.sessionId]!.tokens += tokens
      sessionTokens[u.sessionId]!.costUsd += costUsd
      sessionTokens[u.sessionId]!.inputTokens += u.inputTokens
      sessionTokens[u.sessionId]!.outputTokens += u.outputTokens
      sessionTokens[u.sessionId]!.cacheReadTokens += u.cacheReadInputTokens
      sessionTokens[u.sessionId]!.cacheCreationTokens += u.cacheCreationInputTokens
      sessionTokens[u.sessionId]!.inputCostUsd += u.inputCostUsd
      sessionTokens[u.sessionId]!.outputCostUsd += u.outputCostUsd
      sessionTokens[u.sessionId]!.cacheReadCostUsd += u.cacheReadCostUsd
      sessionTokens[u.sessionId]!.cacheCreationCostUsd += u.cacheCreationCostUsd

      // Per-agent accumulation
      if (!agentTokens[u.agentLocalId]) {
        agentTokens[u.agentLocalId] = { tokens: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, inputCostUsd: 0, outputCostUsd: 0, cacheReadCostUsd: 0, cacheCreationCostUsd: 0 }
      }
      agentTokens[u.agentLocalId]!.tokens += tokens
      agentTokens[u.agentLocalId]!.costUsd += costUsd
      agentTokens[u.agentLocalId]!.inputTokens += u.inputTokens
      agentTokens[u.agentLocalId]!.outputTokens += u.outputTokens
      agentTokens[u.agentLocalId]!.cacheReadTokens += u.cacheReadInputTokens
      agentTokens[u.agentLocalId]!.cacheCreationTokens += u.cacheCreationInputTokens
      agentTokens[u.agentLocalId]!.inputCostUsd += u.inputCostUsd
      agentTokens[u.agentLocalId]!.outputCostUsd += u.outputCostUsd
      agentTokens[u.agentLocalId]!.cacheReadCostUsd += u.cacheReadCostUsd
      agentTokens[u.agentLocalId]!.cacheCreationCostUsd += u.cacheCreationCostUsd

      sessionTurns[u.sessionId] = (sessionTurns[u.sessionId] ?? 0) + 1

      sessionRunTokens[u.agentLocalId] = 0
      sessionOutputEstimates[u.agentLocalId] = 0
      saveStats(
        u.sessionId,
        sessionTokens[u.sessionId]!.tokens,
        sessionTokens[u.sessionId]!.costUsd,
        sessionTurns[u.sessionId] ?? 0,
        0,
      )
    }
  })

  window.agentkeeper.sessions.onStatus((update) => {
    if (update.usageLimit !== undefined && update.agentLocalId) {
      applyUsageLimitHold(update.sessionId, update.agentLocalId, update.usageLimit)
    }
    const s = sessions[update.sessionId]
    if (s) {
      const entry = s.agents.find(agent => agent.isEntryPoint)
      if (update.status != null && update.status !== 'running' && (!update.agentLocalId || !entry || update.agentLocalId === entry.localId)) {
        alerts.release(s.localId)
      }
      const prevStatus = s.status
      if (update.target) {
        const { harnessId, model, effort, permissionMode, sdkSessionId, transcriptHistory } = update.target
        const agent = s.agents.find(a => a.localId === update.agentLocalId)
        const previous = agent?.harnessId ?? s.harnessId
        if (previous !== harnessId) {
          for (const event of s.agentEvents[agent?.localId ?? s.localId] ?? []) event.harnessId ??= previous
        }
        if (!update.target.handoff) Object.assign(s, { harnessId, model, effort, permissionMode })
        s.error = null
        if (agent) Object.assign(agent, { harnessId, model, sdkSessionId, transcriptHistory, handoff: update.target.handoff })
      }
      if (update.agentLocalId) {
        // Agent-level update
        const agent = s.agents.find(a => a.localId === update.agentLocalId)
        if (agent) {
          if (update.status != null) agent.status = update.status
          if (update.sdkSessionId) agent.sdkSessionId = update.sdkSessionId
          agent.lastActivityAt = Date.now()
        }
        if (update.status != null) {
          // Recompute session status from all agents
          const rollup = computeSessionStatus(s.agents)
          const preserveBlocked = s.status === 'blocked' && (rollup === 'idle' || rollup === 'starting')
          if (!preserveBlocked) s.status = rollup
        }
      } else {
        // Session-level update
        if (update.status != null) {
          const preserveBlocked =
            s.status === 'blocked' &&
            (update.status === 'idle' || update.status === 'starting')
          if (!preserveBlocked) s.status = update.status
        }
      }

      const isNowActive = s.status === 'running' || s.status === 'starting'
      const wasActive = prevStatus === 'running' || prevStatus === 'starting'
      if (isNowActive && !wasActive) {
        s.currentTurnStartedAt = Date.now()
        s.currentTurnEndedAt = null
      } else if (!isNowActive && wasActive) {
        s.currentTurnEndedAt = Date.now()
      }

      // Rescue any in-progress tokens on quiescent status
      const quiescent =
        update.status === 'idle' ||
        update.status === 'completed' ||
        update.status === 'inactive' ||
        update.status === 'suspended' ||
        update.status === 'error'
      const agentKey = update.agentLocalId ?? update.sessionId
      const partial = quiescent ? (sessionRunTokens[agentKey] ?? 0) : 0
      if (partial > 0) {
        if (!sessionTokens[update.sessionId]) {
          sessionTokens[update.sessionId] = { tokens: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, inputCostUsd: 0, outputCostUsd: 0, cacheReadCostUsd: 0, cacheCreationCostUsd: 0 }
        }
        sessionTokens[update.sessionId]!.tokens += partial
        sessionRunTokens[agentKey] = 0
        sessionOutputEstimates[agentKey] = 0
        saveStats(
          update.sessionId,
          sessionTokens[update.sessionId]!.tokens,
          sessionTokens[update.sessionId]!.costUsd ?? 0,
          sessionTurns[update.sessionId] ?? 0,
          0,
        )
      }

      if (update.title) s.title = update.title
      if (update.error) s.error = update.error
      if (update.errorDismissed) {
        if (s.status !== 'error') s.error = null
        return
      }
      s.lastActivityAt = Date.now()

      const newStatus = s.status
      if ((newStatus === 'blocked' || newStatus === 'error') && newStatus !== prevStatus) {
        alerts.status(s.localId, newStatus === 'error' ? 'failed' : 'blocked')
      }
      if (
        (newStatus === 'idle' || newStatus === 'completed') &&
        // A session that is only opened again goes from starting to idle.
        (prevStatus === 'running' || prevStatus === 'blocked')
      ) {
        alerts.status(s.localId, 'finished')
      }
    } else {
      const buf = ensureBuffer(update.sessionId)
      if (update.status != null) buf.status = update.status
      if (update.sdkSessionId) {
        buf.sdkSessionId = update.sdkSessionId
        buf.agentLocalId = update.agentLocalId ?? null
      }
      if (update.error) buf.error = update.error
    }
  })

  const unsubAgencyScaling = window.agentkeeper.agencies.onScaling((update) => {
    const byRole = agencyCapacities[update.agencyInstanceId] ??
      (agencyCapacities[update.agencyInstanceId] = {})
    byRole[update.roleId] = {
      roleId: update.roleId,
      live: update.live,
      floor: update.floor,
      ceiling: update.ceiling,
      busy: update.busy,
      idle: update.idle,
      queued: update.queued,
    }
  })
  onScopeDispose(unsubAgencyScaling)

  // Sessions created by another client (mobile, agency orchestrator) aren't in
  // the store yet. Pull the row and track it so it appears app-wide.
  const unsubCreated = window.agentkeeper.sessions.onCreated((localId) => {
    if (sessions[localId]) return
    void window.agentkeeper.sessions.getByLocalId(localId).then((s) => {
      if (s && !sessions[localId]) trackRunning(s)
    })
  })
  onScopeDispose(unsubCreated)

  // Sessions deleted by another client (mobile) linger in the store otherwise.
  // dismiss() is idempotent, so the initiating renderer is unaffected.
  const unsubDeleted = window.agentkeeper.sessions.onDeleted((localId) => {
    if (sessions[localId]) dismiss(localId)
    delete queuedBySession[localId]
  })
  onScopeDispose(unsubDeleted)

  // ─── Queued composer messages ───────────────────────────────────────────────
  // Keyed by session, then agent: main broadcasts one agent's full queue at a
  // time, and an agency session's composer only ever feeds its entry agent.

  const queuedBySession = reactive<Record<string, Record<string, QueuedMessage[]>>>({})

  function queuedFor(sessionId: string): QueuedMessage[] {
    const byAgent = queuedBySession[sessionId]
    if (!byAgent) return []
    return Object.values(byAgent).flat().sort((a, b) => a.createdAt - b.createdAt)
  }

  async function loadQueued(sessionId: string): Promise<void> {
    const messages = await window.agentkeeper.sessions.listQueued(sessionId)
    const byAgent: Record<string, QueuedMessage[]> = {}
    for (const message of messages) (byAgent[message.agentLocalId] ??= []).push(message)
    queuedBySession[sessionId] = byAgent
  }

  async function removeQueued(id: string): Promise<void> {
    await window.agentkeeper.sessions.removeQueued(id)
  }

  async function steerQueued(id: string): Promise<void> {
    await window.agentkeeper.sessions.steerQueued(id)
  }

  async function updateQueued(id: string, text: string): Promise<void> {
    await window.agentkeeper.sessions.updateQueued(id, text)
  }

  async function sendQueuedNow(sessionId: string): Promise<void> {
    const s = sessions[sessionId]
    try {
      await window.agentkeeper.sessions.sendQueuedNow(sessionId)
      if (s) {
        s.error = null
        s.interruptedAt = null
      }
    } catch (err) {
      if (s) s.error = err instanceof Error ? err.message : String(err)
      throw err
    }
  }

  const unsubQueue = window.agentkeeper.sessions.onQueue((update) => {
    const byAgent = (queuedBySession[update.sessionLocalId] ??= {})
    byAgent[update.agentLocalId] = update.messages
  })
  onScopeDispose(unsubQueue)

  const unsubNavigate = window.agentkeeper.notifications?.onNavigate((sessionLocalId) => {
    void router.push(`/sessions/${sessionLocalId}`)
  })
  if (unsubNavigate) onScopeDispose(unsubNavigate)

  // ─── Edit / regenerate ──────────────────────────────────────────────────────

  function truncateAgentEventsAt(
    sessionLocalId: string,
    agentLocalId: string,
    fromUuid: string,
  ): TranscriptEvent[] {
    const s = sessions[sessionLocalId]
    if (!s) return []
    const agentEvts = s.agentEvents[agentLocalId]
    if (!agentEvts) return []
    const cutIndex = agentEvts.findIndex((e) => e.uuid === fromUuid)
    if (cutIndex === -1) return []
    const removed = agentEvts.splice(cutIndex)
    const removedUuids = new Set(removed.map((e) => e.uuid))
    for (let i = s.events.length - 1; i >= 0; i--) {
      if (removedUuids.has(s.events[i]!.uuid)) s.events.splice(i, 1)
    }
    if (streamingPartials[agentLocalId] !== undefined &&
        streamingPartials[agentLocalId]! >= cutIndex) {
      delete streamingPartials[agentLocalId]
    }
    return removed
  }

  async function editAndRerun(
    agentLocalId: string,
    truncateFromUuid: string,
    newText: string,
    attachments?: Attachment[],
  ): Promise<TranscriptEvent[]> {
    const sessionEntry = Object.values(sessions).find((s) =>
      s.agents.some((a) => a.localId === agentLocalId),
    )
    if (!sessionEntry) return []
    player.stop()
    const target = sessionEntry.agentEvents[agentLocalId]?.find((e) => e.uuid === truncateFromUuid)
    const originalText = target
      ? target.content
          .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
          .map((b) => b.text)
          .join('\n') || null
      : null
    // Caller-provided attachments win (lets the editor drop or add images). When
    // absent (regenerate), re-send the image blocks from the targeted message.
    let resolvedAttachments = attachments
    if (resolvedAttachments === undefined) {
      resolvedAttachments = []
      if (target) {
        for (const b of target.content) {
          if (b.type !== 'image') continue
          const src = b.source as { type?: string; media_type?: string; data?: string } | null
          if (src?.type === 'base64' && src.media_type && src.data) {
            const ext = src.media_type.split('/')[1] ?? 'png'
            resolvedAttachments.push({
              name: `image-${resolvedAttachments.length + 1}.${ext}`,
              mimeType: src.media_type,
              content: src.data,
            })
          }
        }
      }
    }
    const removed = truncateAgentEventsAt(sessionEntry.localId, agentLocalId, truncateFromUuid)
    await window.agentkeeper.sessions.editAndRerun(
      agentLocalId,
      truncateFromUuid,
      newText,
      originalText,
      resolvedAttachments,
    )
    return removed
  }

  async function undoEditAndRerun(
    agentLocalId: string,
    sessionLocalId: string,
    removedEvents: TranscriptEvent[],
  ): Promise<void> {
    await window.agentkeeper.sessions.undoEditAndRerun(agentLocalId)
    const s = sessions[sessionLocalId]
    if (!s || removedEvents.length === 0) return
    const agentEvts = s.agentEvents[agentLocalId]
    if (agentEvts) agentEvts.push(...removedEvents)
    s.events.push(...removedEvents)
  }

  /** Reads every transcript of a session again and keeps what streamed in meanwhile. */
  async function reloadSession(localId: string): Promise<void> {
    const [persisted, agentList] = await Promise.all([
      window.agentkeeper.sessions.getByLocalId(localId),
      window.agentkeeper.sessions.getAgents(localId),
    ])
    const s = sessions[localId]
    if (!s) return
    if (!persisted) {
      // Opened from history and never continued, so the runtime has no row for it.
      if (!s.historical) dismiss(localId)
      return
    }
    s.agents = agentList
    s.status = persisted.status
    s.title = persisted.title
    s.lastActivityAt = persisted.lastActivityAt
    s.lastUserMessageAt = persisted.lastUserMessageAt
    if (localId !== currentLiveId.value && !s.events.length) return
    for (const agent of agentList) {
      const seen = new Set((s.agentEvents[agent.localId] ?? []).map((event) => event.uuid))
      const { events, cursor } = await readOlder(historyCursor(agent, s.worktreePath ?? s.projectPath))
      s.older ??= {}
      s.older[agent.localId] = cursor
      if (!events.length) continue
      const saved = new Set(events.map((event) => event.uuid))
      const streamed = (s.agentEvents[agent.localId] ?? []).filter((event) => !seen.has(event.uuid) && !saved.has(event.uuid))
      delete streamingPartials[agent.localId]
      s.agentEvents[agent.localId] = [...events, ...streamed]
    }
    s.events = Object.values(s.agentEvents).flat().sort((a, b) => (a.timestamp ?? '').localeCompare(b.timestamp ?? ''))
  }

  /** `lostEvents` means the runtime could not replay what happened while it was away. */
  async function catchUp(runtimeId: RuntimeId, lostEvents: boolean): Promise<void> {
    const own = Object.values(sessions).filter((s) => runtimeOf(s.localId) === runtimeId)
    for (const id of [...unsavedDrafts]) if (runtimeOf(id) === runtimeId) void saveDraft(id)
    await Promise.all(own.filter((s) => !s.isDraft).map(async (s) => {
      if (lostEvents) await reloadSession(s.localId)
      else if (s.localId === currentLiveId.value) loadMissingTranscripts(s)
      if (queuedBySession[s.localId]) await loadQueued(s.localId)
    }).map((work) => work.catch(() => {})))
  }

  /** Drops the sessions of a connection that was removed or turned off. The server keeps them. */
  function forgetRuntime(runtimeId: RuntimeId): void {
    const gone = (id: string) => runtimeOf(id) === runtimeId
    for (const records of [sessions, sessionTokens, agentTokens, sessionTurns, sessionRunTokens, sessionOutputEstimates,
      agencyCapacities, usageLimitHolds, buffered, queuedBySession, streamingPartials] as Record<string, unknown>[]) {
      for (const id of Object.keys(records)) if (gone(id)) delete records[id]
    }
    for (const id of [...unsavedDrafts]) if (gone(id)) unsavedDrafts.delete(id)
    delete countsByRuntime[runtimeId]
    if (currentLiveId.value && gone(currentLiveId.value)) currentLiveId.value = null
  }

  watch(() => runtimes.connected.map(({ id }) => id), (now, before = []) => {
    for (const id of now) {
      if (before.includes(id)) continue
      void loadStats(id)
      void loadUsageLimitHolds(id)
    }
  }, { immediate: true })
  watch(() => runtimes.listed.map(({ id }) => id), (now, before) => {
    for (const id of before) if (!now.includes(id)) forgetRuntime(id)
  })
  onScopeDispose(window.agentkeeper.runtime.onStatus(({ runtimeId, state }) => {
    if (state === 'connected' || state === 'resynced') void catchUp(runtimeId, state === 'resynced')
  }))

  function loadMissingTranscripts(s: LiveSession): void {
    for (const agent of s.agents) {
      if ((agent.sdkSessionId || agent.transcriptHistory) && !s.agentEvents[agent.localId]?.length) {
        void loadAgentTranscriptFromDisk(s.localId, agent.localId, s.projectPath, agent.sdkSessionId)
      }
    }
  }

  watch(currentLiveId, () => {
    const nonEvictable = new Set(['running', 'starting', 'blocked'])
    for (const [id, s] of Object.entries(sessions)) {
      if (id === currentLiveId.value) continue
      if (nonEvictable.has(s.status)) continue
      // An offline server could not send the transcript again.
      if (runtimes.isRefOffline(id)) continue
      s.events = []
      s.older = {}
      for (const key of Object.keys(s.agentEvents)) {
        s.agentEvents[key] = []
      }
    }
    // Re-load transcript for the newly-active session if events were evicted.
    const id = currentLiveId.value
    if (!id) return
    const s = sessions[id]
    if (!s) return
    loadMissingTranscripts(s)
  })

  return {
    setResponseLanguage,
    sessions,
    queuedFor,
    loadQueued,
    removeQueued,
    steerQueued,
    updateQueued,
    sendQueuedNow,
    agencyCapacities,
    sessionTokens,
    agentTokens,
    sessionTurns,
    sessionRunTokens,
    sessionOutputEstimates,
    streamingPartials,
    latestSuccessfulEdit,
    latestSubagentLaunch,
    liveList,
    currentLiveId,
    currentSession,
    getSession,
    prependHistory,
    start,
    send,
    steer,
    interrupt,
    terminate,
    dismiss,
    focus,
    clearFocus,
    registerExternal,
    openPersisted,
    trackRunning,
    openHistorical,
    openPersistedAgency,
    resumeFromHistory,
    createOrFocusDraft,
    setDraftProject,
    moveDraft,
    setDraftMessage,
    clearSentDraft,
    promoteDraft,
    visibleSessions,
    statusCounts,
    subAgentCount,
    activeAgentCount,
    runningSessionCount,
    editAndRerun,
    undoEditAndRerun,
    usageLimitHolds,
    usageLimitHoldsFor,
    setUsageLimitAutoContinue,
    continueAfterUsageLimit,
  }
})
