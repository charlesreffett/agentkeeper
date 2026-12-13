<script setup lang="ts">
import { t, formatters } from '@/i18n'
import { computed, ref } from 'vue'
import { formatBucket, formatBucketLong, formatTokens, formatUsd } from '@/lib/usageFormat'
import { seriesColor } from '@/composables/useSeriesColors'

export interface ChartSeries {
  key: string
  label: string
  values: number[]
  slot: number | undefined
}

const props = defineProps<{
  buckets: number[]
  resolution: 'hour' | 'day'
  series: ChartSeries[]
  metric: 'cost' | 'tokens'
}>()

const HEIGHT = 200
const GAP = 2
const showTable = ref(false)
const hovered = ref<number | null>(null)

const format = (v: number) => (props.metric === 'cost' ? formatUsd(v) : formatTokens(v))
const formatTick = (v: number) => (props.metric === 'cost' && v >= 1 ? formatters.value.currency(v, { maximumFractionDigits: 0 }) : format(v))

const stackTotals = computed(() => props.buckets.map((_, i) => props.series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0)))

// Round the axis top to a readable tick so gridlines land on clean values.
const axisMax = computed(() => {
  const max = Math.max(0, ...stackTotals.value)
  if (max === 0) return 1
  const raw = max / 4
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? magnitude * 10
  return step * 4
})
const ticks = computed(() => [0, 1, 2, 3, 4].map((i) => (axisMax.value / 4) * i))

// Every Nth label so the axis never crowds; the tooltip names every bucket.
const labelEvery = computed(() => Math.max(1, Math.ceil(props.buckets.length / 8)))

const columns = computed(() =>
  props.buckets.map((start, i) => {
    let y = HEIGHT
    const segments = props.series
      .map((s) => ({ s, v: s.values[i] ?? 0 }))
      .filter(({ v }) => v > 0)
      .map(({ s, v }) => {
        const h = (v / axisMax.value) * HEIGHT
        y -= h
        return { key: s.key, y, h, color: seriesColor(s.slot) }
      })
    return { start, i, segments }
  }),
)

const tooltip = computed(() => {
  if (hovered.value === null) return null
  const i = hovered.value
  const rows = props.series
    .map((s) => ({ key: s.key, label: s.label, value: s.values[i] ?? 0, color: seriesColor(s.slot) }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value)
  return { title: formatBucketLong(props.buckets[i]!, props.resolution), rows, total: stackTotals.value[i] ?? 0, left: ((i + 0.5) / props.buckets.length) * 100 }
})
</script>

<template>
  <section aria-labelledby="usage-chart-title" class="flex flex-col gap-3">
    <div class="flex items-center justify-between gap-3">
      <h2 id="usage-chart-title" class="text-sm font-medium">
        {{ t(`usage.chart.title.${resolution}.${metric}`) }}
      </h2>
      <button
        type="button"
        class="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        :aria-pressed="showTable"
        @click="showTable = !showTable"
      >
        {{ showTable ? t('usage.chart.showChart') : t('usage.chart.showAsTable') }}
      </button>
    </div>

    <ul v-if="series.length > 1" class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" :aria-label="t('usage.chart.legend')">
      <li v-for="s in series" :key="s.key" class="flex items-center gap-1.5">
        <span class="size-2.5 rounded-sm" :style="{ background: seriesColor(s.slot) }" />
        <span class="text-foreground">{{ s.label }}</span>
      </li>
    </ul>

    <div v-if="!showTable" class="relative grid grid-cols-[auto_1fr] gap-x-2">
      <div class="relative h-[200px] w-14 text-right text-[11px] tabular-nums text-muted-foreground" aria-hidden="true">
        <span v-for="tick in ticks" :key="tick" class="absolute right-0 -translate-y-1/2" :style="{ top: `${100 - (tick / axisMax) * 100}%` }">{{ formatTick(tick) }}</span>
      </div>
      <div class="relative">
        <svg
          :viewBox="`0 0 ${buckets.length * 10} ${HEIGHT}`"
          preserveAspectRatio="none"
          class="block h-[200px] w-full overflow-visible"
          role="img"
          :aria-label="t(`usage.chart.description.${resolution}.${metric}`)"
          @mouseleave="hovered = null"
        >
          <line v-for="tick in ticks" :key="tick" x1="0" :x2="buckets.length * 10" :y1="HEIGHT - (tick / axisMax) * HEIGHT" :y2="HEIGHT - (tick / axisMax) * HEIGHT" class="stroke-border" stroke-width="1" vector-effect="non-scaling-stroke" />
          <g v-for="col in columns" :key="col.start">
            <rect
              v-if="hovered === col.i"
              :x="col.i * 10"
              y="0"
              width="10"
              :height="HEIGHT"
              class="fill-muted/60"
            />
            <rect
              v-for="seg in col.segments"
              :key="seg.key"
              :x="col.i * 10 + 1.5"
              :y="seg.y + GAP / 2"
              width="7"
              :height="Math.max(0, seg.h - GAP)"
              :fill="seg.color"
              rx="1"
            />
            <!-- Hit target spans the full column, wider and taller than the bars. -->
            <rect :x="col.i * 10" y="0" width="10" :height="HEIGHT" fill="transparent" @mouseenter="hovered = col.i" />
          </g>
        </svg>
        <div class="relative mt-1 h-4 text-[11px] tabular-nums text-muted-foreground" aria-hidden="true">
          <template v-for="(b, i) in buckets" :key="b">
            <span
              v-if="i % labelEvery === 0"
              class="absolute -translate-x-1/2 whitespace-nowrap"
              :style="{ left: `${((i + 0.5) / buckets.length) * 100}%` }"
            >{{ formatBucket(b, resolution) }}</span>
          </template>
        </div>

        <div
          v-if="tooltip"
          class="pointer-events-none absolute top-0 z-10 min-w-44 rounded-md border border-border bg-popover px-3 py-2 text-xs shadow-md"
          :style="{ left: `${tooltip.left}%`, transform: tooltip.left > 60 ? 'translateX(calc(-100% - 8px))' : 'translateX(8px)' }"
        >
          <div class="mb-1 font-medium text-foreground">{{ tooltip.title }}</div>
          <div v-for="row in tooltip.rows" :key="row.key" class="flex items-center gap-2">
            <span class="size-2 shrink-0 rounded-sm" :style="{ background: row.color }" />
            <span class="flex-1 truncate text-muted-foreground">{{ row.label }}</span>
            <span class="tabular-nums text-foreground">{{ format(row.value) }}</span>
          </div>
          <div v-if="tooltip.rows.length > 1" class="mt-1 flex justify-between border-t border-border pt-1">
            <span class="text-muted-foreground">{{ t('usage.chart.total') }}</span>
            <span class="tabular-nums font-medium text-foreground">{{ format(tooltip.total) }}</span>
          </div>
          <div v-if="!tooltip.rows.length" class="text-muted-foreground">{{ t('usage.chart.noUsage') }}</div>
        </div>
      </div>
    </div>

    <div v-else class="max-h-80 overflow-auto rounded-md border border-border">
      <table class="w-full text-xs tabular-nums">
        <caption class="sr-only">{{ t(`usage.chart.caption.${resolution}.${metric}`) }}</caption>
        <thead class="sticky top-0 bg-background">
          <tr class="text-left text-muted-foreground">
            <th scope="col" class="px-3 py-2 font-normal">{{ resolution === 'hour' ? t('usage.chart.hour') : t('usage.chart.day') }}</th>
            <th v-for="s in series" :key="s.key" scope="col" class="px-3 py-2 text-right font-normal">{{ s.label }}</th>
            <th scope="col" class="px-3 py-2 text-right font-normal">{{ t('usage.chart.total') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(b, i) in buckets" :key="b" class="border-t border-border">
            <th scope="row" class="px-3 py-1.5 text-left font-normal">{{ formatBucketLong(b, resolution) }}</th>
            <td v-for="s in series" :key="s.key" class="px-3 py-1.5 text-right">{{ format(s.values[i] ?? 0) }}</td>
            <td class="px-3 py-1.5 text-right font-medium">{{ format(stackTotals[i] ?? 0) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
