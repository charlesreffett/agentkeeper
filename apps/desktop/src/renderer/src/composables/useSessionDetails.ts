import { LOCAL_RUNTIME_ID, runtimeOf } from '@shared/runtime-identity'
import { computed, onScopeDispose, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import type { LiveSession } from '@/stores/sessions'
import { queryKeys } from '@/lib/queryKeys'

type SessionSource = MaybeRefOrGetter<LiveSession | null | undefined>

export function useLinkedPlan(source: SessionSource) {
  const client = useQueryClient()
  const session = computed(() => toValue(source))
  const projectPath = computed(() => session.value?.projectPath ?? '')
  const sessionId = computed(() => session.value?.localId ?? '')
  const { data } = useQuery({
    queryKey: computed(() => queryKeys.plans.linked(projectPath.value, sessionId.value)),
    enabled: computed(() => !!projectPath.value && !!sessionId.value),
    queryFn: async () => {
      const ids = new Set([sessionId.value, ...(session.value?.agents ?? []).map(agent => agent.localId)])
      const plans = await window.agentkeeper.plans.list(projectPath.value)
      return plans.find(plan => plan.sessionIds.some(id => ids.has(id))) ?? null
    },
    refetchInterval: query => query.state.data?.status === 'running' ? 2000 : false,
  })
  const off = window.agentkeeper.plans.onUpdated((event) => {
    if (event.projectPath !== projectPath.value) return
    void client.invalidateQueries({ queryKey: queryKeys.plans.linked(projectPath.value, sessionId.value) })
  })
  onScopeDispose(off)
  return computed(() => data.value ?? null)
}

export function useChangedFiles(source: SessionSource) {
  const worktree = computed(() => toValue(source)?.worktreePath ?? '')
  const query = useQuery({
    queryKey: computed(() => queryKeys.worktrees.diffStat(worktree.value)),
    enabled: computed(() => !!worktree.value),
    queryFn: () => window.agentkeeper.worktrees.gitDiffStat(worktree.value),
    staleTime: 0,
  })

  let timer: ReturnType<typeof setTimeout> | undefined
  watch(() => toValue(source)?.lastActivityAt, () => {
    clearTimeout(timer)
    if (worktree.value) timer = setTimeout(() => void query.refetch(), 2000)
  })
  onScopeDispose(() => clearTimeout(timer))
  return query
}

export function useSessionWorkItem(source: SessionSource) {
  const reference = computed(() => toValue(source)?.workItem ?? null)
  const runtimeId = computed(() => { const id = toValue(source)?.localId; return id ? runtimeOf(id) : LOCAL_RUNTIME_ID })
  return useQuery({
    queryKey: computed(() => queryKeys.workItems.detail(runtimeId.value, reference.value?.sourceId ?? '', reference.value?.itemId ?? '')),
    enabled: computed(() => !!reference.value),
    queryFn: async () => (await window.agentkeeper.workItems.get(runtimeId.value, { sourceId: reference.value!.sourceId, itemId: reference.value!.itemId })) ?? null,
  })
}
