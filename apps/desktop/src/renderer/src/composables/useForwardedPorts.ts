import { computed, onScopeDispose } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { ForwardedPort } from '@shared/browser'
import { queryKeys } from '@/lib/queryKeys'

/** Ports of the remote runtime that are reachable from this computer. */
export function useForwardedPorts() {
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: queryKeys.browser.forwards(), queryFn: () => window.agentkeeper.browser.forwards() })
  onScopeDispose(window.agentkeeper.browser.onForwardsChanged((ports) => queryClient.setQueryData<ForwardedPort[]>(queryKeys.browser.forwards(), ports)))
  const forward = useMutation({ mutationFn: (port: number) => window.agentkeeper.browser.forwardPort(port) })
  const stop = useMutation({ mutationFn: (port: number) => window.agentkeeper.browser.stopForward(port) })
  return { ports: computed(() => query.data.value ?? []), forward, stop }
}
