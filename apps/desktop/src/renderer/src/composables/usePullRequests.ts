import { computed, type Ref } from 'vue'
import { useStorage } from '@vueuse/core'
import { useQueries } from '@tanstack/vue-query'
import { creationTargets, type CreationTarget } from '@/lib/prCreation'
import { closed, feedbackQuery, pendingFeedback, type Link, type Target } from '@/lib/prFeedback'
import { runtimeOf } from '@shared/runtime-identity'
import { usePluginLists } from './usePluginLists'
import { useProjectsQuery } from './useProjectsQuery'
import type { UnifiedSession } from './useUnifiedSessions'

export const links = useStorage<Record<string, Omit<Link, 'runtimeId'>>>('agentkeeper.sessionPullRequests.v1', {})

export function linkOf(sessionId: string): Link | undefined {
  const saved = links.value[sessionId]
  return saved && { ...saved, runtimeId: runtimeOf(sessionId) }
}

export function usePullRequestTargets() {
  const { projects } = useProjectsQuery()
  const { lists } = usePluginLists()
  return (path: string | null): Target[] => {
    if (!path) return []
    const runtimeId = runtimeOf(path)
    const remotes = projects.value.find(p => p.path === path)?.remotes ?? []
    const targets = remotes.flatMap(({ provider, repository }) =>
      provider && repository && lists.value.get(runtimeId)?.some(p => p.id === provider && p.pullRequestProvider)
        ? [{ runtimeId, provider, repo: repository }] : [])
    return targets.filter((t, i) => targets.findIndex(x => x.provider === t.provider && x.repo === t.repo) === i)
  }
}

export function usePullRequestCreationTargets() {
  const { projects } = useProjectsQuery()
  const { lists } = usePluginLists()
  return (path: string | null): CreationTarget[] => {
    const plugins = path ? lists.value.get(runtimeOf(path)) : undefined
    if (!path || !plugins) return []
    return creationTargets(projects.value.find(p => p.path === path)?.remotes ?? [], plugins, runtimeOf(path))
  }
}

export function usePullRequestAttention(sessions: Ref<UnifiedSession[]>) {
  const targets = usePullRequestTargets()
  const watched = computed(() => sessions.value.flatMap(s => {
    const link = linkOf(s.localId)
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
