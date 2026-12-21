import { computed, type MaybeRefOrGetter, toValue } from 'vue'
import { useQuery, useMutation, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'

export function useWorkflows(projectPath: MaybeRefOrGetter<string>, parentSessionId: MaybeRefOrGetter<string>) {
  const path = computed(() => toValue(projectPath))
  const client = useQueryClient()
  const queryKey = computed(() => queryKeys.workflows.overview(path.value))
  const overview = useQuery({ queryKey, queryFn: () => window.agentkeeper.workflows.inspect(path.value), refetchInterval: 2000 })
  const refresh = () => client.invalidateQueries({ queryKey: queryKey.value })
  const start = useMutation({ mutationFn: ({ id, inputs }: { id: string; inputs: Record<string, unknown> }) => window.agentkeeper.workflows.start(path.value, id, inputs, toValue(parentSessionId)), onSuccess: refresh })
  const decide = useMutation({ mutationFn: ({ runId, stepId, attempt, approved }: { runId: string; stepId: string; attempt: number; approved: boolean }) => window.agentkeeper.workflows.decide(runId, stepId, attempt, approved), onSuccess: refresh })
  const cancel = useMutation({ mutationFn: (id: string) => window.agentkeeper.workflows.cancel(id), onSuccess: refresh })
  return { overview, start, decide, cancel }
}
