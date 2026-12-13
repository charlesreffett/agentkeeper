<script setup lang="ts">
import { t, formatters } from '@/i18n'
import { computed, ref } from 'vue'
import { ChevronDown, ChevronRight } from '@/components/icons/app-icons'
import { formatPercent, formatTokens, formatUsd } from '@/lib/usageFormat'
import { seriesColor } from '@/composables/useSeriesColors'
import type { UsageGroupRow, UsageTotals } from '../../../../shared/ipc-contract'

const props = defineProps<{
  groups: UsageGroupRow[]
  totals: UsageTotals
  groupLabel: string
  slots: Map<string, number>
  /** Keys plotted in the chart; others are folded into "Other" there. */
  plotted: Set<string>
}>()

const emit = defineEmits<{ select: [row: { harnessId: string; model: string }] }>()

type SortKey = 'cost' | 'tokens' | 'requests'
const sortKey = ref<SortKey>('cost')
const collapsed = ref(new Set<string>())

const value = (total: UsageTotals, k: SortKey) => (k === 'cost' ? total.costUsd : k === 'tokens' ? total.processedTokens : total.requests)

const sorted = computed(() => {
  const by = (a: UsageGroupRow, b: UsageGroupRow) => value(b.totals, sortKey.value) - value(a.totals, sortKey.value)
  return [...props.groups].sort(by).map((g) => ({ ...g, children: g.children ? [...g.children].sort(by) : undefined }))
})

const cacheHit = (total: UsageTotals) => {
  const input = total.uncachedInput + total.cacheRead + total.cacheWrite
  return input > 0 ? total.cacheRead / input : null
}
const share = (total: UsageTotals) => (props.totals.processedTokens > 0 ? total.processedTokens / props.totals.processedTokens : 0)
const costOf = (total: UsageTotals) => (total.costUsd === 0 && total.unpricedTokens > 0 ? '—' : formatUsd(total.costUsd))

function toggle(key: string) {
  const next = new Set(collapsed.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  collapsed.value = next
}

function swatch(key: string): string {
  return props.plotted.has(key) ? seriesColor(props.slots.get(key)) : 'var(--usage-other)'
}

const headers = computed<Array<{ key: SortKey; label: string }>>(() => [
  { key: 'cost', label: t('usage.breakdown.costApiValue') },
  { key: 'tokens', label: t('usage.breakdown.tokens') },
  { key: 'requests', label: t('usage.breakdown.requests') },
])
</script>

<template>
  <section aria-labelledby="usage-breakdown-title" class="flex flex-col gap-3">
    <h2 id="usage-breakdown-title" class="text-sm font-medium">{{ t('usage.breakdown.breakdown') }}</h2>
    <div class="overflow-x-auto rounded-md border border-border">
      <table class="w-full text-sm tabular-nums">
        <thead>
          <tr class="border-b border-border text-left text-xs text-muted-foreground">
            <th scope="col" class="px-3 py-2 font-normal">{{ groupLabel }}</th>
            <th v-for="h in headers" :key="h.key" scope="col" class="px-3 py-2 text-right font-normal" :aria-sort="sortKey === h.key ? 'descending' : 'none'">
              <button type="button" class="inline-flex items-center gap-1 hover:text-foreground" :class="sortKey === h.key ? 'text-foreground' : ''" @click="sortKey = h.key">
                {{ h.label }}<ChevronDown v-if="sortKey === h.key" class="size-3" />
              </button>
            </th>
            <th scope="col" class="px-3 py-2 text-right font-normal">{{ t('usage.breakdown.share') }}</th>
            <th scope="col" class="px-3 py-2 text-right font-normal" :title="t('usage.breakdown.cacheReadsAsAShareOfAllInput')">{{ t('usage.breakdown.cacheHit') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!groups.length">
            <td colspan="6" class="px-3 py-8 text-center text-sm text-muted-foreground">{{ t('usage.breakdown.noUsageInThisPeriod') }}</td>
          </tr>
          <template v-for="g in sorted" :key="g.key">
            <tr class="border-b border-border/60" :class="g.children ? 'bg-muted/30' : ''">
              <th scope="row" class="px-3 py-2 text-left font-normal">
                <button v-if="g.children" type="button" class="inline-flex items-center gap-1.5 font-medium" :aria-expanded="!collapsed.has(g.key)" @click="toggle(g.key)">
                  <component :is="collapsed.has(g.key) ? ChevronRight : ChevronDown" class="size-3.5 text-muted-foreground" />
                  {{ g.label }}
                  <span class="text-xs font-normal text-muted-foreground">{{ t('usage.breakdown.modelCount', { count: formatters.number(g.children.length) }, g.children.length) }}</span>
                </button>
                <span v-else class="inline-flex items-center gap-2">
                  <span class="size-2.5 shrink-0 rounded-sm" :style="{ background: swatch(g.key) }" />
                  {{ g.label }}
                </span>
              </th>
              <td class="px-3 py-2 text-right">{{ costOf(g.totals) }}</td>
              <td class="px-3 py-2 text-right">{{ formatTokens(g.totals.processedTokens) }}</td>
              <td class="px-3 py-2 text-right">{{ formatters.number(g.totals.requests) }}</td>
              <td class="px-3 py-2 text-right">{{ formatPercent(share(g.totals)) }}</td>
              <td class="px-3 py-2 text-right text-muted-foreground">{{ cacheHit(g.totals) === null ? '—' : formatPercent(cacheHit(g.totals)!) }}</td>
            </tr>
            <template v-if="g.children && !collapsed.has(g.key)">
              <tr
                v-for="c in g.children"
                :key="c.key"
                class="cursor-pointer border-b border-border/60 hover:bg-muted/40"
                @click="emit('select', { harnessId: c.harnessId ?? g.key, model: c.label })"
              >
                <th scope="row" class="py-2 pl-9 pr-3 text-left font-normal">
                  <button
                    type="button"
                    class="inline-flex items-center gap-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    :aria-label="t('usage.breakdown.detailsFor', { model: c.label })"
                    @click.stop="emit('select', { harnessId: c.harnessId ?? g.key, model: c.label })"
                  >
                    <span class="size-2.5 shrink-0 rounded-sm" :style="{ background: swatch(c.key) }" />
                    <span class="font-mono text-[13px] underline-offset-2 hover:underline">{{ c.label }}</span>
                    <span v-if="c.totals.unpricedTokens > 0 && c.totals.costUsd === 0" class="rounded border border-border px-1 text-[10px] text-muted-foreground" :title="t('usage.breakdown.noPublishedPriceForThisModel')">{{ t('usage.breakdown.unpriced') }}</span>
                  </button>
                </th>
                <td class="px-3 py-2 text-right">{{ costOf(c.totals) }}</td>
                <td class="px-3 py-2 text-right">{{ formatTokens(c.totals.processedTokens) }}</td>
                <td class="px-3 py-2 text-right">{{ formatters.number(c.totals.requests) }}</td>
                <td class="px-3 py-2 text-right">{{ formatPercent(share(c.totals)) }}</td>
                <td class="px-3 py-2 text-right text-muted-foreground">{{ cacheHit(c.totals) === null ? '—' : formatPercent(cacheHit(c.totals)!) }}</td>
              </tr>
            </template>
          </template>
        </tbody>
        <tfoot v-if="groups.length">
          <tr class="font-medium">
            <th scope="row" class="px-3 py-2 text-left">{{ t('usage.breakdown.total') }}</th>
            <td class="px-3 py-2 text-right">{{ formatUsd(totals.costUsd) }}</td>
            <td class="px-3 py-2 text-right">{{ formatTokens(totals.processedTokens) }}</td>
            <td class="px-3 py-2 text-right">{{ formatters.number(totals.requests) }}</td>
            <td class="px-3 py-2 text-right">{{ formatPercent(1) }}</td>
            <td class="px-3 py-2 text-right text-muted-foreground">{{ cacheHit(totals) === null ? '—' : formatPercent(cacheHit(totals)!) }}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  </section>
</template>
