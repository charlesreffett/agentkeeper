import { computed, type Ref } from 'vue'
import { useQueries, useQueryClient } from '@tanstack/vue-query'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useRuntimesStore } from '@/stores/runtimes'
import { runtimeOf, scopeRef, type ProjectScope, type RuntimeId } from '@shared/runtime-identity'

/**
 * Items of every project on every runtime, for the pages with an "All" scope.
 * One query per runtime, so a server that is down only leaves out its own items.
 */
export function useRuntimeUnion<T>(options: {
  enabled: Ref<boolean>
  /** Also ask for each runtime's items outside any project. */
  includeGlobal: boolean
  key: (runtimeId: RuntimeId, paths: string) => readonly unknown[]
  load: (scope: ProjectScope) => Promise<T[]>
  /** Must be unique across runtimes: a ref, not a raw id. */
  id: (item: T) => string
}) {
  const queryClient = useQueryClient()
  const runtimes = useRuntimesStore()
  const { projects } = useProjectsQuery()

  const groups = computed(() => runtimes.listed.map(({ id }) => {
    const paths = projects.value.map((project) => project.path).filter((path) => runtimeOf(path) === id).sort()
    return { id, key: options.key(id, paths.join('|')), scopes: options.includeGlobal ? [scopeRef(id, null), ...paths] : paths }
  }))

  const results = useQueries({
    queries: computed(() => groups.value.map(({ id, key, scopes }) => ({
      queryKey: key,
      enabled: options.enabled.value && !runtimes.isOffline(id),
      queryFn: async (): Promise<T[]> => (await Promise.all(scopes.map((scope) => options.load(scope)))).flat(),
    }))),
  })

  const items = computed<T[]>(() => {
    const byId = new Map<string, T>()
    for (const result of results.value) for (const item of (result.data ?? []) as T[]) byId.set(options.id(item), item)
    return [...byId.values()]
  })

  return {
    items,
    isLoading: computed(() => results.value.some((result) => result.isLoading)),
    invalidate: () => Promise.all(groups.value.map(({ key }) => queryClient.invalidateQueries({ queryKey: key }))),
  }
}
