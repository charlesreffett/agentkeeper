import { toValue, computed, type MaybeRefOrGetter } from 'vue'
import { useQuery, useMutation, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import type { HarnessAuthInfo, HarnessInfo } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'

export function useHarnessList(runtimeId: MaybeRefOrGetter<RuntimeId>) {
  return useQuery({
    queryKey: computed(() => queryKeys.harness.list(toValue(runtimeId))),
    queryFn: (): Promise<HarnessInfo[]> => window.agentkeeper.harness.list(toValue(runtimeId)),
  })
}

export function useActiveHarness(runtimeId: MaybeRefOrGetter<RuntimeId>) {
  return useQuery({
    queryKey: computed(() => queryKeys.harness.active(toValue(runtimeId))),
    queryFn: (): Promise<HarnessInfo> => window.agentkeeper.harness.getActive(toValue(runtimeId)),
  })
}

export function useSetActiveHarness() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ runtimeId, id }: { runtimeId: RuntimeId; id: string }) => window.agentkeeper.harness.setActive(runtimeId, id),
    onSuccess: (_result, { runtimeId }) => {
      void qc.invalidateQueries({ queryKey: queryKeys.harness.list(runtimeId) })
      void qc.invalidateQueries({ queryKey: queryKeys.harness.active(runtimeId) })
    },
  })
}

export function useHarnessAuth(runtimeId: MaybeRefOrGetter<RuntimeId>) {
  return useQuery({
    queryKey: computed(() => queryKeys.harness.auth(toValue(runtimeId))),
    queryFn: (): Promise<HarnessAuthInfo[]> => window.agentkeeper.harness.auth(toValue(runtimeId)),
  })
}
