import { computed, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'

/** A file in a project or worktree, read again whenever something there changes. */
export function useFileContent(root: MaybeRefOrGetter<string>, path: MaybeRefOrGetter<string>) {
  const query = useQuery({
    queryKey: computed(() => queryKeys.files.content(toValue(root), toValue(path))),
    queryFn: () => window.agentkeeper.fs.readFile(toValue(root), toValue(path)),
    enabled: computed(() => !!toValue(root)),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  watch(() => toValue(root), (watched, _previous, onCleanup) => {
    if (!watched) return
    void window.agentkeeper.fs.watchStart(watched)
    const off = window.agentkeeper.fs.onChanged((event) => { if (event.projectPath === watched) void query.refetch() })
    onCleanup(() => {
      off()
      void window.agentkeeper.fs.watchStop(watched)
    })
  }, { immediate: true })
  return query
}
