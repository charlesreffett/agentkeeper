import { computed, ref, watch } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import type { RuntimeId } from '@shared/runtime-identity'
import { queryKeys } from '@/lib/queryKeys'

/** Folders on one runtime's machine, one level at a time. Idle while there is no runtime. */
export function useRemoteFolders(runtimeId: () => RuntimeId | null) {
  const folder = ref('')
  const filter = ref('')
  const search = ref('')
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(filter, (value) => {
    clearTimeout(timer)
    timer = setTimeout(() => { search.value = value.trim() }, 200)
  })

  const query = useQuery({
    queryKey: computed(() => queryKeys.projects.folders(runtimeId(), folder.value, search.value)),
    queryFn: () => window.agentkeeper.projects.browseFolders(runtimeId()!, folder.value, search.value),
    enabled: computed(() => runtimeId() !== null),
    // Never the folders of another machine.
    placeholderData: (previous, query) => (query?.queryKey[0] === runtimeId() ? previous : undefined),
    staleTime: 0,
    retry: false,
  })
  const listing = computed(() => query.data.value ?? null)

  function go(path: string) {
    clearTimeout(timer)
    folder.value = path
    filter.value = ''
    search.value = ''
  }

  return {
    folder,
    filter,
    listing,
    loading: query.isFetching,
    failure: computed(() => {
      if (query.error.value) return query.error.value.message
      return listing.value && !listing.value.ok ? listing.value.error : null
    }),
    go,
  }
}
