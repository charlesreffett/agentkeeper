import { computed, type Ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'

export function useAssignmentActivity(parentId: Ref<string | undefined>) {
  return useQuery({
    queryKey: computed(() => queryKeys.sessions.assignmentActivity(parentId.value)),
    enabled: computed(() => !!parentId.value),
    queryFn: () => window.agentkeeper.sessions.assignmentActivity(parentId.value!),
    refetchInterval: 1000,
  })
}
