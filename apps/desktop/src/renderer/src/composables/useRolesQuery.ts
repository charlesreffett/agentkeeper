import { computed } from 'vue'
import { useQuery, useMutation, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import type { RoleDraft, RoleScope } from '@shared/ipc-contract'
import type { ProjectScope } from '@shared/runtime-identity'

export function useRolesQuery(scope: { value: ProjectScope | null }) {
  const queryClient = useQueryClient()

  const { data: roles, isLoading } = useQuery({
    queryKey: computed(() => queryKeys.roles.list(scope.value ?? '')),
    queryFn: () => window.agentkeeper.roles.list(scope.value!),
    // null = All scope — the union query serves that page state.
    enabled: computed(() => scope.value !== null),
  })

  const { mutateAsync: saveRole } = useMutation({
    mutationFn: ({ scope, path, draft }: { scope: RoleScope; path: ProjectScope; draft: RoleDraft }) =>
      window.agentkeeper.roles.save(scope, path, draft),
    onSuccess: (_data, { path }) =>
      queryClient.invalidateQueries({ queryKey: queryKeys.roles.list(path) }),
  })

  const { mutateAsync: removeRole } = useMutation({
    mutationFn: ({ scope, path, id }: { scope: RoleScope; path: ProjectScope; id: string }) =>
      window.agentkeeper.roles.remove(scope, path, id),
    onSuccess: (_data, { path }) =>
      queryClient.invalidateQueries({ queryKey: queryKeys.roles.list(path) }),
  })

  return {
    roles: computed(() => roles.value ?? []),
    isLoading,
    saveRole,
    removeRole,
  }
}
