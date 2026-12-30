import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import type { SearchHit } from '@shared/ipc-contract'
import { runtimeOf } from '@shared/runtime-identity'
import { queryKeys } from '@/lib/queryKeys'
import type { UnifiedSession } from './useUnifiedSessions'

function batches(sessions: UnifiedSession[]) {
  const groups = new Map<string, UnifiedSession[]>()
  for (const session of sessions) {
    if (session.offline) continue
    // Provider-backed readers may need a running CLI. Do not hold back
    // indexed file matches while waiting for those providers.
    const indexed = !session.harnessId || ['claude-code', 'codex', 'stub'].includes(session.harnessId)
    const runtime = runtimeOf(session.localId) + (indexed ? '' : ':provider')
    if (!groups.has(runtime)) groups.set(runtime, [])
    groups.get(runtime)!.push(session)
  }
  return [...groups.values()]
}

async function search(group: UnifiedSession[], needle: string) {
  const targets = group.map(({ projectPath, localId, harnessId }) => ({ projectPath, sessionId: localId, harnessId }))
  try {
    return await window.agentkeeper.sessions.searchBatch(targets, needle)
  } catch (error) {
    if (!needle || !String(error).includes('RuntimeMethodMissingError')) throw error
    const results: SearchHit[] = []
    for (const target of targets) {
      const snippet = await window.agentkeeper.sessions.searchMessages(target.projectPath, target.sessionId, needle, target.harnessId)
      if (snippet) results.push({ sessionId: target.sessionId, snippet })
    }
    return results
  }
}

export function useSessionSearch(query: Ref<string>, sessions: Ref<UnifiedSession[]>) {
  const term = ref('')
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(query, value => {
    clearTimeout(timer)
    term.value = ''
    timer = setTimeout(() => { term.value = value.trim() }, 150)
  })
  onScopeDispose(() => clearTimeout(timer))

  // Warm file offsets and FTS outside the keystroke path. Empty searches
  // only touch local log files, never starting a provider for discovery.
  const warmed = new Set<string>()
  watch([sessions, () => !!query.value.trim()], ([list, busy], _, cleanup) => {
    if (busy) return
    let stopped = false
    const idle = setTimeout(async () => {
      for (const group of batches(list.filter(s => !warmed.has(s.localId)))) {
        for (let i = 0; i < group.length; i += 8) {
          if (stopped || query.value.trim()) return
          const batch = group.slice(i, i + 8)
          try {
            await search(batch, '')
            batch.forEach(s => warmed.add(s.localId))
          } catch { break }
        }
      }
    }, 1500)
    cleanup(() => { stopped = true; clearTimeout(idle) })
  }, { immediate: true })

  const partial = shallowRef<{ needle: string; found: Map<string, SearchHit> }>()
  const metadata = computed(() => {
    const needle = query.value.trim().toLowerCase()
    return new Set(sessions.value.filter(session =>
      [session.title, session.initialPrompt, session.projectName, session.branch, session.workItemKey]
        .some(text => text?.toLowerCase().includes(needle))).map(s => s.localId))
  })
  const result = useQuery({
    queryKey: computed(() => queryKeys.sessions.search(term.value, sessions.value.map(s => `${s.localId}:${s.lastActivityAt}`))),
    retry: false,
    enabled: computed(() => !!term.value && query.value.trim() === term.value),
    queryFn: async ({ signal }) => {
      const needle = term.value
      const found = new Map<string, SearchHit>()
      partial.value = { needle, found }
      await Promise.all(batches(sessions.value.filter(s => !metadata.value.has(s.localId))).map(async group => {
        for (let i = 0; i < group.length; i += 32) {
          signal.throwIfAborted()
          const batch = group.slice(i, i + 32)
          const snippets = await search(batch, needle)
          signal.throwIfAborted()
          for (const hit of snippets) found.set(hit.sessionId, hit)
          partial.value = { needle, found }
        }
      }))
      return found
    },
  })
  const matches = computed(() => {
    const snippets = term.value !== query.value.trim() ? undefined
      : result.isFetching.value && partial.value?.needle === term.value ? partial.value.found : result.data.value
    return sessions.value.flatMap(session => {
      const hit = snippets?.get(session.localId)
      return metadata.value.has(session.localId) || hit ? [{ session, snippet: hit?.snippet ?? null, agentId: hit?.agentId }] : []
    })
  })
  return { matches, searching: computed(() => query.value.trim() !== term.value || result.isFetching.value), error: result.isError }
}
