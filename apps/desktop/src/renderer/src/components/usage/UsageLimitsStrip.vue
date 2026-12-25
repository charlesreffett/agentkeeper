<script setup lang="ts">
import { t, formatters } from '@/i18n'
import { computed, onBeforeUnmount, ref } from 'vue'
import { TriangleAlert, RefreshCw } from '@/components/icons/app-icons'
import { formatRelativeTime } from '@/lib/format'
import { formatClock, paceOf, type WindowPace } from '@/lib/usagePace'
import type { RuntimeLimitsEntry } from '@/composables/useUsage'
import type { HarnessLimitWindow } from '@shared/ipc-contract'

const props = defineProps<{ entries: RuntimeLimitsEntry[]; refreshing: boolean }>()
defineEmits<{ refresh: [] }>()

// Pace and "updated" labels drift with time even when data doesn't change.
const now = ref(Date.now())
const tick = setInterval(() => { now.value = Date.now() }, 30_000)
onBeforeUnmount(() => clearInterval(tick))

const STALE_MS = 15 * 60_000

const cards = computed(() =>
  props.entries.map((e) => ({
    ...e,
    stale: !!e.snapshot && now.value - e.snapshot.capturedAt > STALE_MS,
    rows: (e.snapshot?.windows ?? []).map((w) => ({ w, pace: paceOf(w, now.value) })),
  })),
)

function detail(w: HarnessLimitWindow, pace: WindowPace): string {
  if (pace.status === 'reset') return t('usage.limits.reset', { time: w.resetsAt ? formatClock(w.resetsAt, now.value) : '' })
  const parts = [t('usage.limits.used', { percent: formatters.value.percent(pace.used / 100) })]
  if (w.resetsAt) parts.push(t('usage.limits.resets', { time: formatClock(w.resetsAt, now.value) }))
  if (pace.used >= 100) parts.push(t('usage.limits.limitReached'))
  else if (pace.limitAt) parts.push(t('usage.limits.limitProjection', { time: formatClock(pace.limitAt, now.value) }))
  else if (pace.projected !== null) parts.push(t('usage.limits.paceProjection', { percent: formatters.value.percent(pace.projected / 100) }))
  return parts.join(' · ')
}

const barClass = (p: WindowPace) =>
  p.severity === 'critical' ? 'bg-destructive' : p.severity === 'warning' ? 'bg-warning' : 'bg-foreground/70'
</script>

<template>
  <section aria-labelledby="usage-limits-title" class="flex flex-col gap-3">
    <div class="flex items-center justify-between">
      <h2 id="usage-limits-title" class="text-sm font-medium">{{ t('usage.limits.planLimits') }} <span class="font-normal text-muted-foreground">{{ t('usage.limits.rightNow') }}</span></h2>
      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
        :disabled="refreshing"
        @click="$emit('refresh')"
      >
        <RefreshCw class="size-3.5" :class="refreshing ? 'animate-spin' : ''" />
        {{ t('usage.limits.refreshLimits') }}
      </button>
    </div>
    <div class="grid gap-3 md:grid-cols-2">
      <article v-for="c in cards" :key="`${c.runtimeId}:${c.harnessId}`" class="flex flex-col gap-3 rounded-lg border border-border p-4" :class="c.stale ? 'opacity-70' : ''">
        <header class="flex items-baseline justify-between gap-2">
          <h3 class="text-sm font-medium">
            {{ c.harnessName }}<span v-if="c.snapshot?.plan" class="font-normal text-muted-foreground"> · {{ c.snapshot.plan }}</span><span v-if="c.machine" class="font-normal text-muted-foreground"> · {{ c.machine }}</span>
          </h3>
          <span class="text-xs text-muted-foreground" aria-live="polite">
            <template v-if="c.refreshing">{{ t('usage.limits.reading') }}</template>
            <template v-else-if="c.snapshot">{{ t('usage.limits.updated', { time: formatRelativeTime(c.snapshot.capturedAt, now) }) }}</template>
          </span>
        </header>

        <ul class="flex flex-col gap-3">
          <li v-for="{ w, pace } in c.rows" :key="w.id" class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="font-medium text-foreground">{{ w.label }}</span>
              <span v-if="pace.status === 'over' && pace.severity !== 'normal'" class="inline-flex items-center gap-1 text-warning">
                <TriangleAlert class="size-3" />{{ t('usage.limits.overPace') }}
              </span>
              <span v-else-if="pace.status === 'on'" class="text-muted-foreground">{{ t('usage.limits.onPace') }}</span>
            </div>
            <div
              class="relative h-2 rounded-full bg-muted"
              role="meter"
              :aria-label="`${c.harnessName} ${w.label}`"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-valuenow="Math.round(Math.min(100, pace.used))"
              :aria-valuetext="detail(w, pace)"
            >
              <div class="h-full rounded-full" :class="barClass(pace)" :style="{ width: `${Math.min(100, pace.used)}%` }" />
              <!-- Where even spending would be by now. -->
              <div
                v-if="pace.elapsed !== null"
                class="absolute -top-0.5 h-3 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
                :style="{ left: `${pace.elapsed * 100}%` }"
                :title="t('usage.limits.elapsed', { percent: formatters.percent(pace.elapsed) })"
              />
            </div>
            <p class="text-xs tabular-nums text-muted-foreground">{{ detail(w, pace) }}</p>
          </li>
        </ul>
      </article>
    </div>
    <p class="text-xs text-muted-foreground">{{ t('usage.limits.theTickOnEachBarMarksHowMuch') }}</p>
  </section>
</template>
