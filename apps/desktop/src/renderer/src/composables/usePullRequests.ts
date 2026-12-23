import { computed, type Ref } from 'vue'
import { useStorage } from '@vueuse/core'
import { useQueries, useQuery } from '@tanstack/vue-query'
import { closed, feedbackQuery, pendingFeedback, type Link, type Target } from '@/lib/prFeedback'
import { queryKeys } from '@/lib/queryKeys'
import { useProjectsQuery } from './useProjectsQuery'
import type { UnifiedSession } from './useUnifiedSessions'

export const links = useStorage<Record<string, Link>>('agentkeeper.sessionPullRequests.v1', {})

export function usePullRequestTargets() {
  const { projects } = useProjectsQuery()
  const plugins = useQuery({ queryKey: queryKeys.plugins.list(), queryFn: () => window.agentkeeper.plugins.list() })
  return (path: string | null): Target[] => {
    const remotes = projects.value.find(p => p.path === path)?.remotes ?? []
    const targets = remotes.flatMap(({ provider, repository }) =>
      provider && repository && plugins.data.value?.some(p => p.id === provider && p.pullRequestProvider)
        ? [{ provider, repo: repository }] : [])
    return targets.filter((t, i) => targets.findIndex(x => x.provider === t.provider && x.repo === t.repo) === i)
  }
}

export function usePullRequestAttention(sessions: Ref<UnifiedSession[]>) {
  const targets = usePullRequestTargets()
  const watched = computed(() => sessions.value.flatMap(s => {
    const link = links.value[s.localId]
    if (!link || !targets(s.projectPath).some(t => t.provider === link.provider && t.repo === link.repo)) return []
    return [{ session: s.localId, link }]
  }))
  const queries = computed(() => {
    const distinct = new Map(watched.value.map(({ link }) => [JSON.stringify(feedbackQuery(link).queryKey), link]))
    return [...distinct.values()].map(link => ({
      ...feedbackQuery(link),
      refetchInterval: 300_000,
    }))
  })
  const results = useQueries({ queries })
  return computed(() => {
    const issues = new Map<string, string>()
    const summaries = new Map<string, string>()
    results.value.forEach(({ data: pr, isError }, i) => {
      const query = queries.value[i]
      if (query && pr && !isError && !closed(pr) && pendingFeedback(pr).count) {
        summaries.set(JSON.stringify(query.queryKey), '#' + pr.number + ' · ' + pr.title)
      }
    })
    for (const { session, link } of watched.value) {
      const summary = summaries.get(JSON.stringify(feedbackQuery(link).queryKey))
      if (summary) issues.set(session, summary)
    }
    return issues
  })
}
