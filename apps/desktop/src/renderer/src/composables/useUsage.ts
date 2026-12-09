import { computed, onBeforeUnmount, ref, toValue, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import type { UsageLimitsEntry, UsageLimitsRefresh, UsageModelDetailRequest, UsageScanStatus, UsageSummaryRequest } from '../../../shared/ipc-contract'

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
  let lastPartialRefresh = 0
  const off = window.agentkeeper.usage.onScanProgress((s) => {
    const finished = status.value?.running && !s.running
    status.value = s
    const partial = s.running && Date.now() - lastPartialRefresh >= 2_000
    if (finished || partial) {
      lastPartialRefresh = Date.now()
      void queryClient.invalidateQueries({ queryKey: queryKeys.usage.all() })
    }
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

export function useUsageRetention() {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: queryKeys.usage.retention(),
    queryFn: () => window.agentkeeper.usage.getRetention(),
  })
  const update = useMutation({
    mutationFn: (days: number | null) => window.agentkeeper.usage.setRetention(days),
    onSuccess: (info) => {
      queryClient.setQueryData(queryKeys.usage.retention(), info)
      void queryClient.invalidateQueries({ queryKey: queryKeys.usage.all() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings.all() })
    },
  })
  return { retention: query.data, update }
}

/** Plan limits per harness. Pushed updates (live rate-limit events, finished
 *  refreshes) land in the cache directly, so every consumer stays current. */
export function useUsageLimits(mode: UsageLimitsRefresh = 'cached') {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: queryKeys.usage.limits(),
    queryFn: () => window.agentkeeper.usage.getLimits(mode),
    refetchInterval: 5 * 60_000,
  })
  const off = window.agentkeeper.usage.onLimitsChanged((entries: UsageLimitsEntry[]) => {
    queryClient.setQueryData(queryKeys.usage.limits(), entries)
  })
  onBeforeUnmount(off)
  const refresh = useMutation({
    mutationFn: () => window.agentkeeper.usage.getLimits('force'),
    onSuccess: (entries) => queryClient.setQueryData(queryKeys.usage.limits(), entries),
  })
  return { limits: query.data, refresh }
}

export function useUsageModelDetail(request: MaybeRefOrGetter<UsageModelDetailRequest | null>) {
  return useQuery({
    queryKey: computed(() => {
      const r = toValue(request)
      return r ? queryKeys.usage.modelDetail(r) : ['usage', 'modelDetail', null] as const
    }),
    queryFn: () => window.agentkeeper.usage.getModelDetail({ ...toValue(request)! }),
    enabled: computed(() => toValue(request) !== null),
    staleTime: 30_000,
  })
}
