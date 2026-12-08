import { computed, onBeforeUnmount, ref, toValue, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import type { UsageScanStatus, UsageSummaryRequest } from '../../../shared/ipc-contract'

export function useUsageSummary(request: MaybeRefOrGetter<UsageSummaryRequest>) {
  return useQuery({
    queryKey: computed(() => queryKeys.usage.summary(toValue(request))),
    queryFn: () => window.agentkeeper.usage.getSummary({ ...toValue(request) }),
    staleTime: 30_000,
    placeholderData: (previous) => previous,
  })
}

/** Live scan progress. A finished scan invalidates summaries so new usage
 *  appears without a manual refresh. */
export function useUsageScan() {
  const queryClient = useQueryClient()
  const status = ref<UsageScanStatus | null>(null)

  void window.agentkeeper.usage.getScanStatus().then((s) => { status.value ??= s })
  const off = window.agentkeeper.usage.onScanProgress((s) => {
    const finished = status.value?.running && !s.running
    status.value = s
    if (finished) void queryClient.invalidateQueries({ queryKey: queryKeys.usage.all() })
  })
  onBeforeUnmount(off)

  const rescan = useMutation({
    mutationFn: () => window.agentkeeper.usage.rescan(),
    onSuccess: (s) => {
      status.value = s
      void queryClient.invalidateQueries({ queryKey: queryKeys.usage.all() })
    },
  })

  return { status, rescan }
}
