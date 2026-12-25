import { computed, onBeforeUnmount, ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import { mergeModelDetails, mergeScans, mergeUsageSummaries } from '@/lib/mergeUsage'
import { useRuntimesStore } from '@/stores/runtimes'
import { formatters, t } from '@/i18n'
import { runtimeOf, runtimeRef, type RuntimeId } from '@shared/runtime-identity'
import type { UsageLimitsEntry, UsageLimitsRefresh, UsageModelDetailRequest, UsageScanStatus, UsageSummary, UsageSummaryRequest } from '@shared/ipc-contract'

/** A project has usage on its own machine only; without one, every machine counts. */
function useUsageRuntimes(projectPath: () => string | null | undefined) {
  const runtimes = useRuntimesStore()
  return computed<RuntimeId[]>(() => {
    const path = projectPath()
    return path ? [runtimeOf(path)] : runtimes.listed.map(({ id }) => id)
  })
}

function useProjectRow() {
  const runtimes = useRuntimesStore()
  return <T extends { key: string; label: string }>(row: T, id: RuntimeId): T => ({
    ...row,
    key: runtimeRef(id, row.key),
    label: runtimes.several ? `${row.label} · ${runtimes.labelOf(id)}` : row.label,
  })
}

export function useUsageSummary(request: MaybeRefOrGetter<UsageSummaryRequest>) {
  const runtimes = useRuntimesStore()
  const projectRow = useProjectRow()
  const ids = useUsageRuntimes(() => toValue(request).projectPath)
  const results = useQueries({
    queries: computed(() => ids.value.map((id) => {
      const current = { ...toValue(request) }
      return {
        queryKey: queryKeys.usage.summary(id, current),
        queryFn: () => window.agentkeeper.usage.getSummary(id, current),
        enabled: !runtimes.isOffline(id),
        staleTime: 30_000,
      }
    })),
  })
  const merged = computed(() => {
    const loaded = results.value.flatMap((result, i) => (result.data ? [withMachine(result.data, ids.value[i]!)] : []))
    return mergeUsageSummaries(loaded, (count) => t('usage.usage.groups.other', { count: formatters.value.number(count) }, count))
  })

  /** A runtime names projects by its own paths, which another machine can have too. */
  function withMachine(summary: UsageSummary, id: RuntimeId): UsageSummary {
    if (toValue(request).groupBy !== 'project') return summary
    const own = <T extends { key: string; label: string }>(row: T): T => (row.key === '__other__' ? row : projectRow(row, id))
    return { ...summary, groups: summary.groups.map(own), series: { ...summary.series, groups: summary.series.groups.map(own) } }
  }

  // The last answer stays up while another range loads.
  const shown = ref<UsageSummary>()
  watch(merged, (next) => { if (next) shown.value = next }, { immediate: true })
  return {
    data: computed(() => merged.value ?? shown.value),
    isPending: computed(() => !merged.value && !shown.value),
    isFetching: computed(() => results.value.some((result) => result.isFetching)),
    /** Machines whose usage is missing from the totals, or as old as the last connection. */
    offline: computed(() => ids.value.filter((id) => runtimes.isOffline(id)).map((id) => runtimes.labelOf(id))),
  }
}

/** Live scan progress. A finished scan invalidates summaries so new usage
 *  appears without a manual refresh. */
export function useUsageScan() {
  const queryClient = useQueryClient()
  const runtimes = useRuntimesStore()
  const statuses = ref(new Map<RuntimeId, UsageScanStatus>())
  const lastPartialRefresh = new Map<RuntimeId, number>()
  const refresh = (id: RuntimeId) => queryClient.invalidateQueries({ queryKey: queryKeys.usage.all(id) })

  watch(() => runtimes.connected.map(({ id }) => id).join(), () => {
    for (const { id } of runtimes.connected) {
      if (statuses.value.has(id)) continue
      void window.agentkeeper.usage.getScanStatus(id)
        .then((status) => { if (!statuses.value.has(id)) statuses.value.set(id, status) })
        .catch(() => {})
    }
  }, { immediate: true })

  const off = window.agentkeeper.usage.onScanProgress((status, id) => {
    const finished = statuses.value.get(id)?.running && !status.running
    statuses.value.set(id, status)
    const partial = status.running && Date.now() - (lastPartialRefresh.get(id) ?? 0) >= 2_000
    if (finished || partial) {
      lastPartialRefresh.set(id, Date.now())
      void refresh(id)
    }
  })
  onBeforeUnmount(off)

  const rescan = useMutation({
    mutationFn: () => Promise.allSettled(runtimes.connected.map(async ({ id }) => {
      statuses.value.set(id, await window.agentkeeper.usage.rescan(id))
      void refresh(id)
    })),
  })

  const status = computed(() => mergeScans(runtimes.connected.flatMap(({ id }) => statuses.value.get(id) ?? [])))
  return { status, rescan }
}

export function useUsageRetention(runtimeId: MaybeRefOrGetter<RuntimeId>) {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: computed(() => queryKeys.usage.retention(toValue(runtimeId))),
    queryFn: () => window.agentkeeper.usage.getRetention(toValue(runtimeId)),
  })
  const update = useMutation({
    mutationFn: async (days: number | null) => {
      const target = toValue(runtimeId)
      const info = await window.agentkeeper.usage.setRetention(target, days)
      queryClient.setQueryData(queryKeys.usage.retention(target), info)
      void queryClient.invalidateQueries({ queryKey: queryKeys.usage.all(target) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings.runtime(target) })
    },
  })
  return { retention: query.data, update }
}

export interface RuntimeLimitsEntry extends UsageLimitsEntry {
  runtimeId: RuntimeId
  /** Machine label when there are several. */
  machine: string | null
}

/** Plan limits per harness and machine: each runtime uses its own logins.
 *  Pushed updates (live rate-limit events, finished refreshes) land in the
 *  cache directly, so every consumer stays current. */
export function useUsageLimits(mode: UsageLimitsRefresh = 'cached') {
  const queryClient = useQueryClient()
  const runtimes = useRuntimesStore()
  const results = useQueries({
    queries: computed(() => runtimes.listed.map(({ id }) => ({
      queryKey: queryKeys.usage.limits(id),
      queryFn: () => window.agentkeeper.usage.getLimits(id, mode),
      enabled: !runtimes.isOffline(id),
      refetchInterval: 5 * 60_000,
    }))),
  })
  const limits = computed<RuntimeLimitsEntry[]>(() => runtimes.listed.flatMap(({ id, label }, i) =>
    (results.value[i]?.data ?? []).map((entry) => ({ ...entry, runtimeId: id, machine: runtimes.several ? label : null }))))
  const off = window.agentkeeper.usage.onLimitsChanged((entries, id) => {
    queryClient.setQueryData(queryKeys.usage.limits(id), entries)
  })
  onBeforeUnmount(off)
  const refresh = useMutation({
    mutationFn: () => Promise.allSettled(runtimes.connected.map(async ({ id }) => {
      queryClient.setQueryData(queryKeys.usage.limits(id), await window.agentkeeper.usage.getLimits(id, 'force'))
    })),
  })
  return { limits, refresh }
}

export function useUsageModelDetail(request: MaybeRefOrGetter<UsageModelDetailRequest | null>) {
  const runtimes = useRuntimesStore()
  const projectRow = useProjectRow()
  const ids = useUsageRuntimes(() => toValue(request)?.projectPath)
  const results = useQueries({
    queries: computed(() => {
      const current = toValue(request)
      if (!current) return []
      return ids.value.map((id) => ({
        queryKey: queryKeys.usage.modelDetail(id, current),
        queryFn: () => window.agentkeeper.usage.getModelDetail(id, { ...current }),
        enabled: !runtimes.isOffline(id),
        staleTime: 30_000,
      }))
    }),
  })
  return {
    data: computed(() => mergeModelDetails(results.value.flatMap((result, i) => (result.data
      ? [{ ...result.data, topProjects: result.data.topProjects.map((row) => projectRow(row, ids.value[i]!)) }]
      : [])))),
    isPending: computed(() => results.value.some((result) => result.isLoading)),
  }
}
