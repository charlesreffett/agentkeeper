import { computed, onScopeDispose, toValue, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { CreateEnvironmentInput, EnvironmentInfo } from '@shared/environments'
import type { RuntimeId } from '@shared/runtime-identity'
import { queryKeys } from '@/lib/queryKeys'

export function useEnvironments(runtimeId: MaybeRefOrGetter<RuntimeId>) {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: computed(() => queryKeys.environments.list(toValue(runtimeId))),
    queryFn: () => window.agentkeeper.environments.list(toValue(runtimeId)),
  })
  onScopeDispose(window.agentkeeper.environments.onChanged((list, from) => {
    queryClient.setQueryData<EnvironmentInfo[]>(queryKeys.environments.list(from), list)
  }))
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.environments.list(toValue(runtimeId)) })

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
