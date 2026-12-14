import { computed, onScopeDispose, type Ref } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import type { Approval, ApprovalDecisionInput } from '@shared/ipc-contract'

/** Every pending approval in the app. One query backs the session view and
 *  the sidebar badges, so a decision anywhere updates both. */
export function usePendingApprovals() {
  const queryClient = useQueryClient()
  const key = queryKeys.approvals.pending()
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => window.agentkeeper.approvals.list(),
  })
  const off = window.agentkeeper.approvals.onChanged(() => {
    void queryClient.invalidateQueries({ queryKey: key })
  })
  onScopeDispose(off)

  const pending = computed<Approval[]>(() => data.value ?? [])
  const countBySession = computed(() => {
    const counts = new Map<string, number>()
    for (const a of pending.value) counts.set(a.sessionLocalId, (counts.get(a.sessionLocalId) ?? 0) + 1)
    return counts
  })

  const decide = useMutation({
    mutationFn: (input: ApprovalDecisionInput) => window.agentkeeper.approvals.decide({ ...input }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  })

  return { pending, countBySession, decide }
}

export function useSessionApprovals(sessionLocalId: Ref<string | null | undefined>) {
  const all = usePendingApprovals()
  const pending = computed(() => all.pending.value.filter(a => a.sessionLocalId === sessionLocalId.value))
  return { pending, decide: all.decide }
}
