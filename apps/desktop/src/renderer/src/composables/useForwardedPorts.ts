import { computed, onScopeDispose } from 'vue'
import type { RuntimeId } from '@shared/runtime-identity'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { ForwardedPort } from '@shared/browser'
import { queryKeys } from '@/lib/queryKeys'

/** Ports of a server's machine that are reachable from this computer. */
export function useForwardedPorts(runtimeId: () => RuntimeId) {
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: computed(() => queryKeys.browser.forwards(runtimeId())), queryFn: () => window.agentkeeper.browser.forwards(runtimeId()) })
  onScopeDispose(window.agentkeeper.browser.onForwardsChanged((event) => queryClient.setQueryData<ForwardedPort[]>(queryKeys.browser.forwards(event.runtimeId), event.ports)))
  const forward = useMutation({ mutationFn: (port: number) => window.agentkeeper.browser.forwardPort(runtimeId(), port) })
  const stop = useMutation({ mutationFn: (port: number) => window.agentkeeper.browser.stopForward(runtimeId(), port) })
  return { ports: computed(() => query.data.value ?? []), forward, stop }
}
