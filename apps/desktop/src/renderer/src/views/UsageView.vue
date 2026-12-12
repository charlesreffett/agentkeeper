<script setup lang="ts">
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
import { formatDelta, formatPercent, formatTokens, formatUsd, USAGE_COST_LABEL, USAGE_COST_EXPLANATION } from '@/lib/usageFormat'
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
const { data: summary, isPending, isFetching } = useUsageSummary(request)
const { status: scan, rescan } = useUsageScan()
const { limits, refresh: refreshLimits } = useUsageLimits('ifStale')
// Only harnesses that can report plan limits for this login get a card.
const limitCards = computed(() => (limits.value ?? []).filter((e) => e.snapshot?.available))
const limitsRefreshing = computed(() => refreshLimits.isPending.value || (limits.value ?? []).some((e) => e.refreshing))

const RANGES: Array<{ value: UsageRangeDays; label: string; title: string }> = [
  { value: 1, label: '24h', title: 'Past 24 hours' },
  { value: 7, label: '7d', title: 'Past 7 days' },
  { value: 30, label: '30d', title: 'Past 30 days' },
  { value: 90, label: '90d', title: 'Past 90 days' },
  { value: 365, label: '1y', title: 'Past year' },
]
// Only offer ranges the retention setting can fill.
const rangeOptions = computed(() => {
  const keep = summary.value?.retentionDays
  return RANGES.filter((r) => keep === null || keep === undefined || r.value <= keep)
})
watch(rangeOptions, (opts) => {
  if (!opts.some((o) => o.value === prefs.value.rangeDays)) prefs.value.rangeDays = opts[opts.length - 1]!.value
})

const METRICS = [
  { value: 'cost' as const, label: 'Cost' },
  { value: 'tokens' as const, label: 'Tokens' },
]
const GROUP_OPTIONS: Array<{ value: UsageGroupBy; label: string }> = [
  { value: 'model', label: 'Model' },
  { value: 'harness', label: 'Harness' },
  { value: 'project', label: 'Project' },
  { value: 'source', label: 'Source' },
  { value: 'role', label: 'Role' },
  { value: 'agency', label: 'Agency' },
]
const groupBy = computed({
  get: () => prefs.value.groupBy as string,
  set: (v: string) => { prefs.value.groupBy = v as UsageGroupBy },
})
const groupLabel = computed(() => GROUP_OPTIONS.find((o) => o.value === prefs.value.groupBy)?.label ?? 'Group')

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
  const metricOf = (t: { costUsd: number; processedTokens: number }) => (prefs.value.metric === 'cost' ? t.costUsd : t.processedTokens)
  const shown = leafRows.value.filter((r) => plotted.value.has(r.key))
  const rest = leafRows.value.filter((r) => !plotted.value.has(r.key)).reduce((s, r) => s + metricOf(r.totals), 0)
  const segs = shown.map((r) => ({ key: r.key, label: r.label, value: metricOf(r.totals), color: seriesColor(slots.value.get(r.key)) }))
  if (rest > 0) segs.push({ key: '__other__', label: 'Other', value: rest, color: 'var(--usage-other)' })
  return segs
})

const typeSegments = computed<ShareSegment[]>(() => {
  const t = totals.value
  if (!t) return []
  return [
    { key: 'input', label: 'Input', value: t.uncachedInput, color: 'var(--usage-ink-60)' },
    { key: 'read', label: 'Cache read', value: t.cacheRead, color: 'var(--usage-ink-30)' },
    { key: 'write', label: 'Cache write', value: t.cacheWrite, color: 'var(--usage-ink-80)' },
    { key: 'output', label: 'Output', value: t.output, color: 'var(--usage-ink-100)' },
  ]
})

const cacheHitRate = computed(() => {
  const t = totals.value
  if (!t) return null
  const input = t.uncachedInput + t.cacheRead + t.cacheWrite
  return input > 0 ? t.cacheRead / input : null
})
const prevCacheHitRate = computed(() => {
  const t = prev.value
  if (!t) return null
  const input = t.uncachedInput + t.cacheRead + t.cacheWrite
  return input > 0 ? t.cacheRead / input : null
})
const modelCount = computed(() => leafRows.value.length)
const harnessCount = computed(() => new Set(leafRows.value.map((r) => r.harnessId ?? r.key)).size)

const detailRequest = ref<UsageModelDetailRequest | null>(null)
function openModel(row: { harnessId: string; model: string }) {
  detailRequest.value = { ...row, rangeDays: prefs.value.rangeDays, projectPath: projectPath.value }
}
const detailHarnessName = computed(() =>
  summary.value?.groups.find((g) => g.key === detailRequest.value?.harnessId)?.label ?? detailRequest.value?.harnessId ?? '')

const rangeTitle = computed(() => RANGES.find((r) => r.value === prefs.value.rangeDays)?.title.toLowerCase() ?? '')
const priorLabel = computed(() => `vs prior ${prefs.value.rangeDays === 1 ? '24h' : `${prefs.value.rangeDays}d`}`)

const kpis = computed(() => {
  const t = totals.value
  if (!t) return []
  return [
    {
      key: 'cost',
      label: USAGE_COST_LABEL,
      hint: USAGE_COST_EXPLANATION,
      value: t.costUsd === 0 && t.unpricedTokens > 0 ? '—' : formatUsd(t.costUsd),
      delta: formatDelta(t.costUsd, prev.value?.costUsd),
    },
    { key: 'tokens', label: 'Processed tokens', value: formatTokens(t.processedTokens), delta: formatDelta(t.processedTokens, prev.value?.processedTokens) },
    {
      key: 'cache',
      label: 'Cache hit rate',
      hint: 'Cache reads as a share of all input tokens.',
      value: cacheHitRate.value === null ? '—' : formatPercent(cacheHitRate.value),
      delta: null,
      sub: prevCacheHitRate.value === null ? undefined : `${formatPercent(prevCacheHitRate.value)} prior`,
    },
    {
      key: 'requests',
      label: 'Requests',
      value: t.requests.toLocaleString(),
      delta: formatDelta(t.requests, prev.value?.requests),
      sub: `${modelCount.value} ${modelCount.value === 1 ? 'model' : 'models'} · ${harnessCount.value} ${harnessCount.value === 1 ? 'harness' : 'harnesses'}`,
    },
  ]
})

const notes = computed(() => {
  const s = summary.value
  if (!s) return []
  const out: string[] = []
  if (s.totals.unpricedTokens > 0) {
    out.push(`${formatTokens(s.totals.unpricedTokens)} tokens are on models with no published price and are excluded from cost.`)
  }
  if (s.earliestHour !== null && s.earliestHour > s.window.start) {
    out.push(`History starts ${new Date(s.earliestHour).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}; earlier usage was not kept.`)
  }
  if (s.ledgerOnlyBefore !== null && s.ledgerOnlyBefore > s.window.start) {
    out.push(`Before ${new Date(s.ledgerOnlyBefore).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, only sessions run in AgentKeeper are counted.`)
  }
  return out
})

const scanLabel = computed(() => {
  const s = scan.value
  if (!s) return ''
  if (s.running) return s.filesTotal ? `Reading transcripts ${s.filesDone.toLocaleString()} / ${s.filesTotal.toLocaleString()}` : 'Reading transcripts…'
  if (s.lastError) return `Last scan failed: ${s.lastError}`
  return s.lastScanAt ? `Updated ${formatRelativeTime(s.lastScanAt)}` : 'Not scanned yet'
})
const scanning = computed(() => !!scan.value?.running || rescan.isPending.value)
</script>

<template>
  <div class="usage-root h-full flex flex-col overflow-hidden">
    <header class="shrink-0 border-b border-border px-6 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <h1 class="text-base font-semibold mr-auto">Usage</h1>
      <ScopeBar :scope="scope" :options="options" :label="label" :color="color" @select="setScope" @pick-and-add="pickAndAdd" />
      <SegmentedToggle v-model="prefs.rangeDays" :options="rangeOptions" label="Period" />
      <SegmentedToggle v-model="prefs.metric" :options="METRICS" label="Metric" />
      <label class="flex items-center gap-2 text-xs text-muted-foreground">
        Group by
        <PillSelect v-model="groupBy" :options="GROUP_OPTIONS" align="end" />
      </label>
    </header>

    <div class="flex-1 overflow-auto">
      <div class="mx-auto flex max-w-6xl flex-col gap-8 p-6">
        <div class="-mb-4 flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>Showing the {{ rangeTitle }}{{ projectPath ? ` in ${label}` : ' across all projects' }}, including sessions run outside AgentKeeper.</span>
          <span class="flex items-center gap-2" aria-live="polite">
            {{ scanLabel }}
            <button
              type="button"
              class="rounded p-1 hover:bg-muted hover:text-foreground disabled:opacity-50"
              :disabled="scanning"
              aria-label="Rescan transcripts"
              title="Rescan transcripts"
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
        <section aria-label="Totals" class="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border lg:grid-cols-4">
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
              <template v-else>No prior period</template>
            </span>
            <span v-if="k.delta && k.sub" class="text-xs text-muted-foreground">{{ k.sub }}</span>
          </div>
        </section>

        <template v-if="summary">
          <p class="-mt-5 text-xs text-muted-foreground">{{ USAGE_COST_EXPLANATION }}</p>
          <UsageStackedChart
            :buckets="summary.series.buckets"
            :resolution="summary.window.resolution"
            :series="chartSeries"
            :metric="prefs.metric"
          />

          <section aria-label="Composition" class="grid gap-6 md:grid-cols-2">
            <UsageShareBar :label="`${prefs.metric === 'cost' ? 'Cost' : 'Tokens'} by ${groupLabel.toLowerCase()}`" :segments="shareSegments" />
            <UsageShareBar label="Tokens by type" :segments="typeSegments" />
          </section>

          <UsageBreakdownTable
            :groups="summary.groups"
            :totals="summary.totals"
            :group-label="prefs.groupBy === 'model' ? 'Harness / model' : groupLabel"
            :slots="slots"
            :plotted="plotted"
            @select="openModel"
          />

          <section v-if="summary.tasks.length" aria-labelledby="usage-tasks-title" class="flex flex-col gap-3">
            <div>
              <h2 id="usage-tasks-title" class="text-sm font-medium">Estimated cost / API value per task</h2>
              <p class="text-xs text-muted-foreground">AgentKeeper sessions linked to a work item; whole-session totals for sessions active in this period.</p>
            </div>
            <div class="overflow-x-auto rounded-md border border-border">
              <table class="w-full text-sm tabular-nums">
                <thead>
                  <tr class="border-b border-border text-left text-xs text-muted-foreground">
                    <th scope="col" class="px-3 py-2 font-normal">Task</th>
                    <th scope="col" class="px-3 py-2 text-right font-normal">Cost</th>
                    <th scope="col" class="px-3 py-2 text-right font-normal">Tokens</th>
                    <th scope="col" class="px-3 py-2 text-right font-normal">Sessions</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="t in summary.tasks" :key="`${t.sourceId}:${t.externalRef}`" class="border-b border-border/60 last:border-0">
                    <th scope="row" class="px-3 py-2 text-left font-normal">
                      <span class="font-mono text-xs text-muted-foreground">{{ t.externalRef }}</span>
                      <span v-if="t.title" class="ml-2">{{ t.title }}</span>
                    </th>
                    <td class="px-3 py-2 text-right">{{ t.costUsd === 0 && t.unpricedTokens > 0 ? '—' : formatUsd(t.costUsd) }}</td>
                    <td class="px-3 py-2 text-right">{{ formatTokens(t.processedTokens) }}</td>
                    <td class="px-3 py-2 text-right">{{ t.sessions }}</td>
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
      :range-label="`Past ${prefs.rangeDays === 1 ? '24 hours' : prefs.rangeDays === 365 ? 'year' : `${prefs.rangeDays} days`}${projectPath ? ` · ${label}` : ''}`"
      @close="detailRequest = null"
    />
  </div>
</template>
