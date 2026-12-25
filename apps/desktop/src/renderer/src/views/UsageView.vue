<script setup lang="ts">
import { t, formatters } from '@/i18n'
import { computed, ref, watch } from 'vue'
import { Info, RefreshCw } from '@/components/icons/app-icons'
import ScopeBar from '@/components/ScopeBar.vue'
import PillSelect from '@/components/PillSelect.vue'
import SegmentedToggle from '@/components/usage/SegmentedToggle.vue'
import UsageStackedChart, { type ChartSeries } from '@/components/usage/UsageStackedChart.vue'
import UsageShareBar, { type ShareSegment } from '@/components/usage/UsageShareBar.vue'
import UsageBreakdownTable from '@/components/usage/UsageBreakdownTable.vue'
import UsageLimitsStrip from '@/components/usage/UsageLimitsStrip.vue'
import UsageModelSheet from '@/components/usage/UsageModelSheet.vue'
import { Skeleton } from '@/components/ui/skeleton'
import { usePageScope } from '@/composables/usePageScope'
import { useUsageLimits, useUsageScan, useUsageSummary } from '@/composables/useUsage'
import { assignSeriesSlots, seriesColor } from '@/composables/useSeriesColors'
import { formatDelta, formatPercent, formatTokens, formatUsd } from '@/lib/usageFormat'
import { formatRelativeTime } from '@/lib/format'
import type { UsageGroupBy, UsageModelDetailRequest, UsageRangeDays } from '../../../shared/ipc-contract'

const PREFS_KEY = 'agentkeeper:usage:prefs'
interface Prefs { rangeDays: UsageRangeDays; metric: 'cost' | 'tokens'; groupBy: UsageGroupBy }
const DEFAULT_PREFS: Prefs = { rangeDays: 30, metric: 'cost', groupBy: 'model' }

function loadPrefs(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>) }
  } catch {
    return DEFAULT_PREFS
  }
}

const prefs = ref<Prefs>(loadPrefs())
watch(prefs, (p) => localStorage.setItem(PREFS_KEY, JSON.stringify(p)), { deep: true })

const { scope, options, label, color, setScope, pickAndAdd, isAll, currentProject } = usePageScope('usage')
const projectPath = computed(() => (isAll.value ? null : currentProject.value?.path ?? null))

const request = computed(() => ({ rangeDays: prefs.value.rangeDays, groupBy: prefs.value.groupBy, projectPath: projectPath.value }))
const { data: summary, isPending, isFetching, offline } = useUsageSummary(request)
const { status: scan, rescan } = useUsageScan()
const { limits, refresh: refreshLimits } = useUsageLimits('ifStale')
// Only harnesses that can report plan limits for this login get a card.
const limitCards = computed(() => limits.value.filter((e) => e.snapshot?.available))
const limitsRefreshing = computed(() => refreshLimits.isPending.value || limits.value.some((e) => e.refreshing))

const RANGES: UsageRangeDays[] = [1, 7, 30, 90, 365]
function rangeTitle(days: UsageRangeDays): string {
  if (days === 365) return t('usage.range.pastYear')
  const count = days === 1 ? 24 : days
  return t(days === 1 ? 'usage.range.pastHours' : 'usage.range.pastDays', { count: formatters.value.number(count) }, count)
}
function rangeShort(days: UsageRangeDays): string {
  if (days === 365) return formatters.value.number(1, { style: 'unit', unit: 'year', unitDisplay: 'narrow' })
  return formatters.value.duration(days === 1 ? { hours: 24 } : { days })
}
// Only offer ranges the retention setting can fill.
const rangeOptions = computed(() => {
  const keep = summary.value?.retentionDays
  return RANGES.filter((days) => keep === null || keep === undefined || days <= keep)
    .map((days) => ({ value: days, label: rangeShort(days), title: rangeTitle(days) }))
})
watch(rangeOptions, (opts) => {
  if (!opts.some((o) => o.value === prefs.value.rangeDays)) prefs.value.rangeDays = opts[opts.length - 1]!.value
})

const METRICS = computed(() => [
  { value: 'cost' as const, label: t('usage.dashboard.cost') },
  { value: 'tokens' as const, label: t('usage.dashboard.tokens') },
])
const GROUP_OPTIONS = computed<Array<{ value: UsageGroupBy; label: string }>>(() => [
  { value: 'model', label: t('usage.dashboard.model') },
  { value: 'harness', label: t('usage.dashboard.harness') },
  { value: 'project', label: t('usage.dashboard.project') },
  { value: 'source', label: t('usage.dashboard.source') },
  { value: 'role', label: t('usage.dashboard.role') },
  { value: 'agency', label: t('usage.dashboard.agency') },
])
const groupBy = computed({
  get: () => prefs.value.groupBy as string,
  set: (v: string) => { prefs.value.groupBy = v as UsageGroupBy },
})
const groupLabel = computed(() => GROUP_OPTIONS.value.find((o) => o.value === prefs.value.groupBy)?.label ?? t('usage.dashboard.group'))

const totals = computed(() => summary.value?.totals)
const prev = computed(() => summary.value?.previousTotals ?? null)

const plottedKeys = computed(() => (summary.value?.series.groups ?? []).map((g) => g.key).filter((k) => k !== '__other__'))
const slots = computed(() => assignSeriesSlots(plottedKeys.value))
const plotted = computed(() => new Set(plottedKeys.value))

const chartSeries = computed<ChartSeries[]>(() =>
  (summary.value?.series.groups ?? []).map((g) => ({
    key: g.key,
    label: g.label,
    values: prefs.value.metric === 'cost' ? g.costUsd : g.tokens,
    slot: g.key === '__other__' ? undefined : slots.value.get(g.key),
  })),
)

const leafRows = computed(() => (summary.value?.groups ?? []).flatMap((g) => g.children ?? [g]))
const shareSegments = computed<ShareSegment[]>(() => {
  const metricOf = (total: { costUsd: number; processedTokens: number }) => (prefs.value.metric === 'cost' ? total.costUsd : total.processedTokens)
  const shown = leafRows.value.filter((r) => plotted.value.has(r.key))
  const rest = leafRows.value.filter((r) => !plotted.value.has(r.key)).reduce((s, r) => s + metricOf(r.totals), 0)
  const segs = shown.map((r) => ({ key: r.key, label: r.label, value: metricOf(r.totals), color: seriesColor(slots.value.get(r.key)) }))
  if (rest > 0) segs.push({ key: '__other__', label: t('usage.dashboard.other'), value: rest, color: 'var(--usage-other)' })
  return segs
})

const typeSegments = computed<ShareSegment[]>(() => {
  const total = totals.value
  if (!total) return []
  return [
    { key: 'input', label: t('usage.dashboard.input'), value: total.uncachedInput, color: 'var(--usage-ink-60)' },
    { key: 'read', label: t('usage.dashboard.cacheRead'), value: total.cacheRead, color: 'var(--usage-ink-30)' },
    { key: 'write', label: t('usage.dashboard.cacheWrite'), value: total.cacheWrite, color: 'var(--usage-ink-80)' },
    { key: 'output', label: t('usage.dashboard.output'), value: total.output, color: 'var(--usage-ink-100)' },
  ]
})

const cacheHitRate = computed(() => {
  const total = totals.value
  if (!total) return null
  const input = total.uncachedInput + total.cacheRead + total.cacheWrite
  return input > 0 ? total.cacheRead / input : null
})
const prevCacheHitRate = computed(() => {
  const total = prev.value
  if (!total) return null
  const input = total.uncachedInput + total.cacheRead + total.cacheWrite
  return input > 0 ? total.cacheRead / input : null
})
const modelCount = computed(() => leafRows.value.length)
const harnessCount = computed(() => new Set(leafRows.value.map((r) => r.harnessId ?? r.key)).size)

const detailRequest = ref<UsageModelDetailRequest | null>(null)
function openModel(row: { harnessId: string; model: string }) {
  detailRequest.value = { ...row, rangeDays: prefs.value.rangeDays, projectPath: projectPath.value }
}
const detailHarnessName = computed(() =>
  summary.value?.groups.find((g) => g.key === detailRequest.value?.harnessId)?.label ?? detailRequest.value?.harnessId ?? '')

const priorLabel = computed(() => {
  const count = prefs.value.rangeDays === 1 ? 24 : prefs.value.rangeDays
  return t(prefs.value.rangeDays === 1 ? 'usage.range.priorHours' : 'usage.range.priorDays', { count: formatters.value.number(count) }, count)
})

const kpis = computed(() => {
  const total = totals.value
  if (!total) return []
  return [
    {
      key: 'cost',
      label: t('usage.cost.label'),
      hint: t('usage.cost.explanation'),
      value: total.costUsd === 0 && total.unpricedTokens > 0 ? '—' : formatUsd(total.costUsd),
      delta: formatDelta(total.costUsd, prev.value?.costUsd),
    },
    { key: 'tokens', label: t('usage.dashboard.processedTokens'), value: formatTokens(total.processedTokens), delta: formatDelta(total.processedTokens, prev.value?.processedTokens) },
    {
      key: 'cache',
      label: t('usage.dashboard.cacheHitRate'),
      hint: t('usage.dashboard.cacheReadsAsAShareOfAllInput'),
      value: cacheHitRate.value === null ? '—' : formatPercent(cacheHitRate.value),
      delta: null,
      sub: prevCacheHitRate.value === null ? undefined : t('usage.dashboard.priorPercent', { percent: formatPercent(prevCacheHitRate.value) }),
    },
    {
      key: 'requests',
      label: t('usage.dashboard.requests'),
      value: formatters.value.number(total.requests),
      delta: formatDelta(total.requests, prev.value?.requests),
      sub: t('usage.dashboard.modelsCount', { count: formatters.value.number(modelCount.value) }, modelCount.value) + ' · ' + t('usage.dashboard.harnessesCount', { count: formatters.value.number(harnessCount.value) }, harnessCount.value),
    },
  ]
})

const notes = computed(() => {
  const s = summary.value
  if (!s) return []
  const out: string[] = []
  if (offline.value.length) out.push(t('usage.dashboard.offlineNote', { machines: formatters.value.list(offline.value) }))
  if (s.totals.unpricedTokens > 0) {
    out.push(t('usage.dashboard.unpricedNote', { count: formatTokens(s.totals.unpricedTokens) }, s.totals.unpricedTokens))
  }
  if (s.earliestHour !== null && s.earliestHour > s.window.start) {
    out.push(t('usage.dashboard.historyNote', { date: formatters.value.date(s.earliestHour, { month: 'short', day: 'numeric', year: 'numeric' }) }))
  }
  if (s.ledgerOnlyBefore !== null && s.ledgerOnlyBefore > s.window.start) {
    out.push(t('usage.dashboard.ledgerNote', { date: formatters.value.date(s.ledgerOnlyBefore, { month: 'short', day: 'numeric' }) }))
  }
  return out
})

const scanLabel = computed(() => {
  const s = scan.value
  if (!s) return ''
  if (s.running) return s.filesTotal ? t('usage.dashboard.scanProgress', { done: formatters.value.number(s.filesDone), total: formatters.value.number(s.filesTotal) }) : t('usage.dashboard.readingTranscripts')
  if (s.lastError) return t('usage.dashboard.scanFailed', { error: s.lastError })
  return s.lastScanAt ? t('usage.dashboard.updated', { time: formatRelativeTime(s.lastScanAt) }) : t('usage.dashboard.notScannedYet')
})
const scanning = computed(() => !!scan.value?.running || rescan.isPending.value)
</script>

<template>
  <div class="usage-root h-full flex flex-col overflow-hidden">
    <header class="shrink-0 border-b border-border px-6 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <h1 class="text-base font-semibold mr-auto">{{ t('usage.dashboard.usage') }}</h1>
      <ScopeBar :scope="scope" :options="options" :label="label" :color="color" @select="setScope" @pick-and-add="pickAndAdd" />
      <SegmentedToggle v-model="prefs.rangeDays" :options="rangeOptions" :label="t('usage.dashboard.period')" />
      <SegmentedToggle v-model="prefs.metric" :options="METRICS" :label="t('usage.dashboard.metric')" />
      <label class="flex items-center gap-2 text-xs text-muted-foreground">
        {{ t('usage.dashboard.groupBy') }}
        <PillSelect v-model="groupBy" :options="GROUP_OPTIONS" align="end" />
      </label>
    </header>

    <div class="flex-1 overflow-auto">
      <div class="mx-auto flex max-w-6xl flex-col gap-8 p-6">
        <div class="-mb-4 flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>{{ projectPath ? t('usage.dashboard.projectScope', { range: rangeTitle(prefs.rangeDays), project: label }) : t('usage.dashboard.allScope', { range: rangeTitle(prefs.rangeDays) }) }}</span>
          <span class="flex items-center gap-2" aria-live="polite">
            {{ scanLabel }}
            <button
              type="button"
              class="rounded p-1 hover:bg-muted hover:text-foreground disabled:opacity-50"
              :disabled="scanning"
              :aria-label="t('usage.dashboard.rescanTranscripts')"
              :title="t('usage.dashboard.rescanTranscripts')"
              @click="rescan.mutate()"
            >
              <RefreshCw class="size-3.5" :class="scanning ? 'animate-spin' : ''" />
            </button>
          </span>
        </div>

        <UsageLimitsStrip
          v-if="limitCards.length"
          :entries="limitCards"
          :refreshing="limitsRefreshing"
          @refresh="refreshLimits.mutate()"
        />

        <!-- KPI tiles -->
        <section :aria-label="t('usage.dashboard.totals')" class="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border lg:grid-cols-4">
          <template v-if="isPending">
            <div v-for="i in 4" :key="i" class="bg-background p-4"><Skeleton class="mb-3 h-3 w-24" /><Skeleton class="h-7 w-28" /></div>
          </template>
          <div v-for="k in kpis" v-else :key="k.key" class="flex flex-col gap-1 bg-background p-4" :class="isFetching ? 'opacity-70 transition-opacity' : ''">
            <span class="flex items-center gap-1 text-xs text-muted-foreground">
              {{ k.label }}
              <Info v-if="k.hint" class="size-3" :title="k.hint" :aria-label="k.hint" />
            </span>
            <span class="text-2xl font-semibold tabular-nums tracking-tight">{{ k.value }}</span>
            <span class="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
              <template v-if="k.delta">
                <span class="text-foreground">{{ k.delta.text }}</span> {{ priorLabel }}
              </template>
              <template v-else-if="k.sub">{{ k.sub }}</template>
              <template v-else>{{ t('usage.dashboard.noPriorPeriod') }}</template>
            </span>
            <span v-if="k.delta && k.sub" class="text-xs text-muted-foreground">{{ k.sub }}</span>
          </div>
        </section>

        <template v-if="summary">
          <p class="-mt-5 text-xs text-muted-foreground">{{ t('usage.cost.explanation') }}</p>
          <UsageStackedChart
            :buckets="summary.series.buckets"
            :resolution="summary.window.resolution"
            :series="chartSeries"
            :metric="prefs.metric"
          />

          <section :aria-label="t('usage.dashboard.composition')" class="grid gap-6 md:grid-cols-2">
            <UsageShareBar :label="t(`usage.composition.${prefs.metric}.${prefs.groupBy}`)" :segments="shareSegments" />
            <UsageShareBar :label="t('usage.dashboard.tokensByType')" :segments="typeSegments" />
          </section>

          <UsageBreakdownTable
            :groups="summary.groups"
            :totals="summary.totals"
            :group-label="prefs.groupBy === 'model' ? t('usage.dashboard.harnessModel') : groupLabel"
            :slots="slots"
            :plotted="plotted"
            @select="openModel"
          />

          <section v-if="summary.tasks.length" aria-labelledby="usage-tasks-title" class="flex flex-col gap-3">
            <div>
              <h2 id="usage-tasks-title" class="text-sm font-medium">{{ t('usage.dashboard.estimatedCostApiValuePerTask') }}</h2>
              <p class="text-xs text-muted-foreground">{{ t('usage.dashboard.agentkeeperSessionsLinkedToAWorkItemWhole') }}</p>
            </div>
            <div class="overflow-x-auto rounded-md border border-border">
              <table class="w-full text-sm tabular-nums">
                <thead>
                  <tr class="border-b border-border text-left text-xs text-muted-foreground">
                    <th scope="col" class="px-3 py-2 font-normal">{{ t('usage.dashboard.task') }}</th>
                    <th scope="col" class="px-3 py-2 text-right font-normal">{{ t('usage.dashboard.cost') }}</th>
                    <th scope="col" class="px-3 py-2 text-right font-normal">{{ t('usage.dashboard.tokens') }}</th>
                    <th scope="col" class="px-3 py-2 text-right font-normal">{{ t('usage.dashboard.sessions') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="total in summary.tasks" :key="`${total.sourceId}:${total.externalRef}`" class="border-b border-border/60 last:border-0">
                    <th scope="row" class="px-3 py-2 text-left font-normal">
                      <span class="font-mono text-xs text-muted-foreground">{{ total.externalRef }}</span>
                      <span v-if="total.title" class="ml-2">{{ total.title }}</span>
                    </th>
                    <td class="px-3 py-2 text-right">{{ total.costUsd === 0 && total.unpricedTokens > 0 ? '—' : formatUsd(total.costUsd) }}</td>
                    <td class="px-3 py-2 text-right">{{ formatTokens(total.processedTokens) }}</td>
                    <td class="px-3 py-2 text-right">{{ formatters.number(total.sessions) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <ul v-if="notes.length" class="flex flex-col gap-1 text-xs text-muted-foreground">
            <li v-for="n in notes" :key="n" class="flex gap-1.5"><Info class="mt-0.5 size-3 shrink-0" />{{ n }}</li>
          </ul>
        </template>
      </div>
    </div>
    <UsageModelSheet
      :request="detailRequest"
      :harness-name="detailHarnessName"
      :range-label="projectPath ? t('usage.dashboard.projectRange', { range: rangeTitle(prefs.rangeDays), project: label }) : rangeTitle(prefs.rangeDays)"
      @close="detailRequest = null"
    />
  </div>
</template>
