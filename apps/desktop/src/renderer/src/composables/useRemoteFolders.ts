import { computed, ref, watch } from 'vue'
import { keepPreviousData, useQuery } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'

/** Folders on the runtime's machine, one level at a time. */
export function useRemoteFolders(enabled: () => boolean) {
  const folder = ref('')
  const filter = ref('')
  const search = ref('')
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(filter, (value) => {
    clearTimeout(timer)
    timer = setTimeout(() => { search.value = value.trim() }, 200)
  })

  const query = useQuery({
    queryKey: computed(() => queryKeys.projects.folders(folder.value, search.value)),
    queryFn: () => window.agentkeeper.projects.browseFolders(folder.value, search.value),
    enabled: computed(enabled),
    placeholderData: keepPreviousData,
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
