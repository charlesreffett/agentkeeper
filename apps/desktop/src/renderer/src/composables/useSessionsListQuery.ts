import { computed } from 'vue'
import type { Ref } from 'vue'
import { useQueries, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import { useRuntimesStore } from '@/stores/runtimes'
import { runtimeOf, scopeProject, scopeRef, type ProjectScope } from '@shared/runtime-identity'
import type { RecentProject, Session, SessionSummary } from '@shared/ipc-contract'

export function useSessionsListQuery(projects: Ref<RecentProject[]>) {
  const queryClient = useQueryClient()

  const runtimes = useRuntimesStore()

  // Every registered project plus each runtime's sessions without a project,
  // so general chats show up in the home list too.
  const buckets = computed(() => runtimes.listed.flatMap(({ id }) => [
    ...projects.value.filter((p) => runtimeOf(p.path) === id).map((p) => p.path),
    scopeRef(id, null),
  ]))

  const persistedResults = useQueries({
    queries: computed(() =>
      buckets.value.map((scope) => ({
        queryKey: queryKeys.sessions.persisted(scope),
        queryFn: (): Promise<Session[]> =>
          window.agentkeeper.sessions.listPersisted(scope).catch(() => []),
      })),
    ),
  })

  const historicalResults = useQueries({
    queries: computed(() =>
      buckets.value.map((scope) => ({
        queryKey: queryKeys.sessions.historical(scope),
        queryFn: (): Promise<{ projectPath: string | null; summary: SessionSummary }[]> =>
          window.agentkeeper.sessions.list(scope)
            .then((items) => items.map((s) => ({ projectPath: scopeProject(scope), summary: s })))
            .catch(() => []),
      })),
    ),
  })

  const trackedSdkIdResults = useQueries({
    queries: computed(() =>
      buckets.value.map((scope) => ({
        queryKey: queryKeys.sessions.trackedSdkIds(scope),
        queryFn: (): Promise<string[]> =>
          window.agentkeeper.sessions.listTrackedSdkIds(scope).catch(() => []),
      })),
    ),
  })

  const trackedSdkIds = computed(() => {
    const all = trackedSdkIdResults.value.flatMap((r) => r.data ?? [])
    return new Set(all)
  })

  const persistedSessions = computed(() => {
    const all: Session[] = persistedResults.value.flatMap((r) => r.data ?? [])
    const seen = new Set<string>()
    return all.filter((s) => {
      if (seen.has(s.localId)) return false
      seen.add(s.localId)
      return true
    })
  })

  const historicalSessions = computed(() => {
    const all: { projectPath: string | null; summary: SessionSummary }[] = historicalResults.value.flatMap(
      (r) => r.data ?? [],
    )
    const seen = new Set<string>()
    return all
      .filter(({ summary: s }) => {
        if (seen.has(s.id)) return false
        seen.add(s.id)
        if (trackedSdkIds.value.has(s.id)) return false
        return true
      })
      .sort((a, b) => b.summary.lastActivityAt - a.summary.lastActivityAt)
  })

  const isLoading = computed(
    () =>
      persistedResults.value.some((r) => r.isLoading) ||
      historicalResults.value.some((r) => r.isLoading) ||
      trackedSdkIdResults.value.some((r) => r.isLoading),
  )

  function invalidateScope(scope: ProjectScope) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.persisted(scope) })
    void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.historical(scope) })
    void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.trackedSdkIds(scope) })
  }

  function invalidateAll() {
    for (const scope of buckets.value) invalidateScope(scope)
  }

  return {
    persistedSessions,
    historicalSessions,
    isLoading,
    invalidateScope,
    invalidateAll,
  }
}
