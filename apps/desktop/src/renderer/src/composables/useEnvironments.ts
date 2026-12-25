import { computed, onScopeDispose } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { CreateEnvironmentInput, EnvironmentInfo } from '@shared/environments'
import { queryKeys } from '@/lib/queryKeys'

export function useEnvironments() {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: queryKeys.environments.list(),
    queryFn: () => window.agentkeeper.environments.list(),
  })
  onScopeDispose(window.agentkeeper.environments.onChanged((list) => {
    queryClient.setQueryData<EnvironmentInfo[]>(queryKeys.environments.list(), list)
  }))
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.environments.list() })

  const api = window.agentkeeper.environments
  const create = useMutation({ mutationFn: (input: CreateEnvironmentInput) => api.create({ ...input }), onSettled: refresh })
  const act = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: 'check' | 'suspend' | 'resume' | 'cancel' | 'forget' | 'connect' }) => { await api[action](id) },
    onSettled: refresh,
  })
  const findOrphans = useMutation({
    mutationFn: ({ projectPath, recipeId }: { projectPath: string; recipeId: string }) => api.findOrphans(projectPath, recipeId),
    onSettled: refresh,
  })
  const previewDestroy = useMutation({ mutationFn: (id: string) => api.previewDestroy(id) })
  const destroy = useMutation({
    mutationFn: ({ id, confirmation }: { id: string; confirmation: string }) => api.destroy(id, confirmation),
    onSettled: refresh,
  })
  return { environments: computed(() => data.value ?? []), create, act, findOrphans, previewDestroy, destroy }
}
