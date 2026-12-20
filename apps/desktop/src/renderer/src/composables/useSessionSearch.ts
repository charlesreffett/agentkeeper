import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import type { UnifiedSession } from './useUnifiedSessions'

export function useSessionSearch(query: Ref<string>, sessions: Ref<UnifiedSession[]>) {
  const term = ref('')
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(query, value => {
    clearTimeout(timer)
    timer = setTimeout(() => { term.value = value.trim() }, 250)
  })
  onScopeDispose(() => clearTimeout(timer))
  const result = useQuery({
    queryKey: computed(() => queryKeys.sessions.search(term.value, sessions.value.map(s => `${s.localId}:${s.lastActivityAt}`))),
    enabled: computed(() => !!term.value),
    queryFn: async ({ signal }) => {
      const matches: { session: UnifiedSession; snippet: string | null }[] = []
      const needle = term.value.toLowerCase()
      for (const session of sessions.value) {
        if (signal.aborted) throw new Error('Search canceled')
        const metadata = [session.title, session.initialPrompt, session.projectName, session.branch, session.workItemKey]
          .some(text => text?.toLowerCase().includes(needle))
        const snippet = metadata ? null : await window.agentkeeper.sessions.searchMessages(session.projectPath, session.localId, needle, session.harnessId)
        if (metadata || snippet) matches.push({ session, snippet })
      }
      return matches
    },
  })
  return { matches: computed(() => result.data.value ?? []), searching: computed(() => query.value.trim() !== term.value || result.isFetching.value), error: result.isError }
}
