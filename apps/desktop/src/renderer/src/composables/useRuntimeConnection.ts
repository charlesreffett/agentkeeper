import { computed, onScopeDispose } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { RuntimeConnectionSetting } from '@shared/ipc-contract'
import { queryKeys } from '@/lib/queryKeys'

/** Which runtime this window drives, and switching it. */
export function useRuntimeConnection() {
  const queryClient = useQueryClient()
  const { data: info } = useQuery({
    queryKey: queryKeys.runtime.info(),
    queryFn: () => window.agentkeeper.runtime.info(),
    staleTime: 0,
  })
  const stop = window.agentkeeper.runtime.onStatus(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.runtime.info() })
  })
  onScopeDispose(stop)

  const { mutateAsync: setConnection, isPending: switching, error } = useMutation({
    mutationFn: (connection: RuntimeConnectionSetting) => window.agentkeeper.runtime.setConnection(connection),
    onSuccess: (next) => queryClient.setQueryData(queryKeys.runtime.info(), next),
  })

  const { mutate: retry, isPending: retrying } = useMutation({
    mutationFn: () => window.agentkeeper.runtime.retry(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.runtime.info() }),
  })

  return {
    info,
    retry,
    retrying,
    isRemote: computed(() => info.value?.connection.kind === 'ssh'),
    setConnection,
    switching,
    error,
  }
}
