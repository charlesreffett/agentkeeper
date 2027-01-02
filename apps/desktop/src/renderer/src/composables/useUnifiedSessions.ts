import { computed, watch } from 'vue'
import { t } from '@/i18n'
import { useRouter } from 'vue-router'
import { useSessionStore } from '@/stores/sessions'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useSessionsListQuery } from '@/composables/useSessionsListQuery'
import { projectColor } from '@/lib/projectColor'
import { generalTarget, openDraft, projectTarget } from '@/lib/newDraft'
import { draftCopy } from '@/lib/linkedProjects'
import { stillHere } from '@/lib/stillHere'
import { useRuntimesStore } from '@/stores/runtimes'
import { displayPath, rawOf, runtimeOf, scopeRef } from '@shared/runtime-identity'
import { toast } from 'vue-sonner'
import { liveSessionTitle } from '@/lib/sessionTitle'
import type { LiveSessionStatus } from '@shared/ipc-contract'

export type UnifiedSessionSource = 'live' | 'persisted' | 'historical'

/**
 * Normalized entry for one session regardless of backing store. Single source of
 * truth for the home list and the session rail so both surfaces stay consistent.
 */
export interface UnifiedSession {
  localId: string
  harnessId?: string
  parentSessionId?: string | null
  title: string
  /** Its server is disconnected: what shows is the last known state, and nothing can be sent. */
  offline: boolean
  status: LiveSessionStatus | 'inactive'
  source: UnifiedSessionSource
  /** null = no-project (general) session. */
  projectPath: string | null
  projectName: string
  projectColor: string
  workItemKey: string | null
  workItemTitle: string | null
  initialPrompt: string
  lastActivityAt: number
  currentTurnEndedAt?: number | null
  lastUserMessageAt: number | null
  model: string | null
  branch: string | null
  agencyName: string | null
  attentionRoles?: string[]
  awaitsAnswer?: boolean
  messageCount: number | null
}

export function useUnifiedSessions() {
  const router = useRouter()
  const sessionStore = useSessionStore()
  const runtimes = useRuntimesStore()
  const { projects } = useProjectsQuery()
  const { persistedSessions, historicalSessions, isLoading, invalidateAll, invalidateScope } =
    useSessionsListQuery(projects)

  // Persisted rows that are already live (e.g. started before the store
  // subscribed) need an in-memory entry so the chat can stream into them.
  watch(
    () => [persistedSessions.value, runtimes.connected] as const,
    ([sessions]) => {
      for (const s of sessions) {
        if (runtimes.isRefOffline(s.localId)) continue
        if ((s.status === 'running' || s.status === 'starting') && !sessionStore.getSession(s.localId)) {
          sessionStore.trackRunning(s)
        }
      }
    },
    { immediate: true },
  )

  function pathToProjectName(projectPath: string | null): string {
    if (!projectPath) return ''
    const found = projects.value.find((p) => p.path === projectPath)
    if (found) return found.name
    return displayPath(projectPath).split('/').pop() ?? ''
  }

  /** Nobody can tell whether a session on a disconnected server still runs. */
  function shown<S extends UnifiedSession['status']>(ref: string, status: S): { status: S | 'inactive'; offline: boolean } {
    const offline = runtimes.isRefOffline(ref)
    return { offline, status: offline && (status === 'running' || status === 'starting') ? 'inactive' : status }
  }

  const unifiedSessions = computed<UnifiedSession[]>(() => {
    const inMemory = Object.values(sessionStore.sessions)
    const memoryIds = new Set(inMemory.map((s) => s.localId))
    // Historical JSONL rows already open in-memory would duplicate a live session.
    const memorySdkIds = new Set(
      inMemory.flatMap((s) => s.agents.map((a) => a.sdkSessionId)).filter((id): id is string => id !== null),
    )

    // Drafts only join the list once their first message starts the session.
    const live: UnifiedSession[] = inMemory.filter((s) => !s.isDraft).map((s) => {
      const projectName = pathToProjectName(s.projectPath)
      return {
        harnessId: s.harnessId,
        localId: s.localId,
        parentSessionId: s.parentSessionId,
        title:
          liveSessionTitle(s) ?? '(no messages)',
        ...shown(s.localId, s.status),
        source: 'live' as const,
        attentionRoles: s.agents.filter(a => a.status === 'blocked' || a.status === 'error').map(a => a.roleName ?? a.localId),
        awaitsAnswer: s.awaitsAnswer,
        projectPath: s.projectPath,
        projectName,
        projectColor: projectColor(projectName),
        workItemKey: s.workItem?.externalRef ?? null,
        workItemTitle: s.workItem?.title ?? null,
        initialPrompt: s.initialPrompt,
        lastActivityAt: s.lastActivityAt,
        currentTurnEndedAt: s.currentTurnEndedAt,
        lastUserMessageAt: s.lastUserMessageAt,
        model: s.model,
        branch: s.branch,
        agencyName: s.agencyName,
        messageCount: null,
      }
    })

    const previous: UnifiedSession[] = persistedSessions.value
      .filter((s) => !memoryIds.has(s.localId))
      .map((s) => {
        const projectName = pathToProjectName(s.projectPath)
        return {
          harnessId: s.harnessId,
          localId: s.localId,
          parentSessionId: s.parentSessionId,
          title: s.workItem?.title ?? s.title ?? (s.initialPrompt.trim() || '(no messages)'),
          ...shown(s.localId, s.status),
          source: 'persisted' as const,
          projectPath: s.projectPath,
          projectName,
          projectColor: projectColor(projectName),
          workItemKey: s.workItem?.externalRef ?? null,
          workItemTitle: s.workItem?.title ?? null,
          initialPrompt: s.initialPrompt,
          lastActivityAt: s.lastActivityAt,
          lastUserMessageAt: s.lastUserMessageAt,
          model: s.model,
          branch: s.branch,
          agencyName: s.agencyName,
          messageCount: null,
        }
      })

    const historical: UnifiedSession[] = historicalSessions.value
      .filter(({ summary: s }) => !memorySdkIds.has(s.id))
      .map(({ projectPath, summary: s }) => {
        const projectName = pathToProjectName(projectPath)
        return {
          harnessId: s.harnessId,
          localId: s.id,
          title: s.firstUserMessage ?? t('sessions.list.noUserMessage'),
          ...shown(s.id, 'inactive' as const),
          source: 'historical' as const,
          projectPath,
          projectName,
          projectColor: projectColor(projectName),
          workItemKey: null,
          workItemTitle: null,
          initialPrompt: s.firstUserMessage ?? '',
          lastActivityAt: s.lastActivityAt,
          lastUserMessageAt: null,
          model: s.model,
          branch: s.gitBranch,
          agencyName: null,
          messageCount: s.messageCount,
        }
      })

    const parents = new Map<string, string>()
    for (const session of persistedSessions.value) {
      for (const child of session.remoteChildren ?? []) {
        parents.set(JSON.stringify([rawOf(session.localId), child.assignmentId, child.workerId]), session.localId)
      }
    }
    const remoteParents = new Map<string, string>()
    for (const session of persistedSessions.value) {
      const link = session.remoteParent
      if (!link) continue
      const parent = parents.get(JSON.stringify([link.parentId, link.assignmentId, rawOf(session.localId)]))
      if (parent && runtimeOf(parent) !== runtimeOf(session.localId)) remoteParents.set(session.localId, parent)
    }
    const chats = [...live, ...previous]
    for (const chat of chats) {
      const parent = remoteParents.get(chat.localId)
      if (parent) chat.parentSessionId = parent
    }
    return [...chats, ...historical].sort(
      (a, b) => (b.lastUserMessageAt ?? b.lastActivityAt) - (a.lastUserMessageAt ?? a.lastActivityAt),
    )
  })

  /** Open a session in the chat. The session carries its own project context —
   *  no app-wide focus to set. */
  function open(entry: UnifiedSession): string | undefined {
    switch (entry.source) {
      case 'live':
        void router.push(`/sessions/${entry.localId}`)
        return entry.localId
      case 'persisted': {
        const persisted = persistedSessions.value.find((p) => p.localId === entry.localId)
        if (persisted) {
          sessionStore.openPersisted(persisted)
          void router.push(`/sessions/${entry.localId}`)
          return entry.localId
        }
        break
      }
      case 'historical': {
        const hist = historicalSessions.value.find(({ summary: s }) => s.id === entry.localId)
        if (hist) {
          // openHistorical keys the in-memory session under a fresh localId, not
          // the JSONL summary id — navigate to the id it returns or the route
          // won't match the store and we fall through to a blank draft.
          const localId = sessionStore.openHistorical(hist.projectPath, hist.summary)
          void router.push(`/sessions/${localId}`)
          return localId
        }
        break
      }
    }
  }

  const scopeOf = (entry: UnifiedSession) => scopeRef(runtimeOf(entry.localId), entry.projectPath)

  /** Delete an entry regardless of its backing store. */
  async function remove(entry: UnifiedSession): Promise<void> {
    switch (entry.source) {
      case 'live':
        await window.agentkeeper.sessions.terminate(entry.localId)
        sessionStore.dismiss(entry.localId)
        break
      case 'persisted':
        await window.agentkeeper.sessions.deletePersisted(entry.localId)
        invalidateScope(scopeOf(entry))
        break
      case 'historical':
        await window.agentkeeper.sessions.deleteHistorical(scopeOf(entry), entry.localId)
        invalidateScope(scopeOf(entry))
        break
    }
  }

  /** Create (or focus) a draft. Defaults to a no-project draft — context is
   *  now a per-session choice made in the compose header, not inherited from
   *  an app-wide focus. */
  async function createNewSession(projectPath: string | null = null): Promise<string | null> {
    const project = projects.value.find((p) => p.path === projectPath)
    const target = project
      ? projectTarget(draftCopy(project, projects.value, (id) => !runtimes.isOffline(id), unifiedSessions.value).path)
      : projectPath ? projectTarget(projectPath) : generalTarget()
    const here = stillHere(router)
    try {
      const localId = await openDraft(target)
      if (here()) void router.push(`/sessions/${localId}`)
      return localId
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
      return null
    }
  }

  return {
    unifiedSessions,
    persistedSessions,
    isLoading,
    invalidateAll,
    open,
    remove,
    createNewSession,
  }
}
