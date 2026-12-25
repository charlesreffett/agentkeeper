import { computed, onScopeDispose, type Ref } from 'vue'
import { useMutation, useQueries, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import { useRuntimesStore } from '@/stores/runtimes'
import { runtimeOf } from '@shared/runtime-identity'
import type { Approval, ApprovalDecisionInput } from '@shared/ipc-contract'

/** Every pending approval of every runtime. The same queries back the session
 *  view and the sidebar badges, so a decision anywhere updates both. */
export function usePendingApprovals() {
  const queryClient = useQueryClient()
  const runtimes = useRuntimesStore()
  const results = useQueries({
    queries: computed(() => runtimes.listed.map(({ id }) => ({
      queryKey: queryKeys.approvals.pending(id),
      queryFn: () => window.agentkeeper.approvals.list(id),
    }))),
  })
  const refresh = (ref: string) => queryClient.invalidateQueries({ queryKey: queryKeys.approvals.pending(runtimeOf(ref)) })
  onScopeDispose(window.agentkeeper.approvals.onChanged((event) => { void refresh(event.sessionLocalId) }))

  const pending = computed<Approval[]>(() => results.value.flatMap((result) => result.data ?? []))
  const countBySession = computed(() => {
    const counts = new Map<string, number>()
    for (const a of pending.value) counts.set(a.sessionLocalId, (counts.get(a.sessionLocalId) ?? 0) + 1)
    return counts
  })

  const decide = useMutation({
    mutationFn: (input: ApprovalDecisionInput) => window.agentkeeper.approvals.decide({ ...input }),
    onSettled: (_result, _error, { id }) => refresh(id),
  })

  return { pending, countBySession, decide }
}

export function useSessionApprovals(sessionLocalId: Ref<string | null | undefined>) {
  const all = usePendingApprovals()
  const pending = computed(() => all.pending.value.filter(a => a.sessionLocalId === sessionLocalId.value))
  return { pending, decide: all.decide }
}
