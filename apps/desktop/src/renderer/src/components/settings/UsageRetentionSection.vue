<script setup lang="ts">
import { computed } from 'vue'
import { toast } from 'vue-sonner'
import PillSelect from '@/components/PillSelect.vue'
import { useUsageRetention } from '@/composables/useUsage'
import type { RuntimeId } from '@shared/runtime-identity'
import { formatters, t } from '@/i18n'

const DAY_MS = 86_400_000
const OPTIONS = computed(() => (['30', '90', '365', 'forever'] as const).map((value) => ({ value, label: t(`settings.retention.option.${value}`) })))

const props = defineProps<{ runtimeId: RuntimeId }>()
const { retention, update } = useUsageRetention(() => props.runtimeId)

const formatDate = (ms: number) => formatters.value.date(ms, { month: 'short', day: 'numeric', year: 'numeric' })

const current = computed(() => {
  const days = retention.value?.retentionDays
  return days === null ? 'forever' : String(days ?? 90)
})

const pending = computed(() => {
  const r = retention.value
  if (!r?.pendingPruneAfter || r.retentionDays === null || r.earliestHour === null) return null
  const cutoff = Date.now() - r.retentionDays * DAY_MS
  if (r.earliestHour >= cutoff) return null
  return { from: formatDate(r.earliestHour), to: formatDate(cutoff), on: formatDate(r.pendingPruneAfter) }
})

function choose(value: string) {
  const days = value === 'forever' ? null : Number(value)
  const previous = retention.value?.retentionDays
  const lowering = days !== null && (previous === null || previous === undefined || days < previous)
  const earliest = retention.value?.earliestHour ?? null
  const cutoff = days === null ? 0 : Date.now() - days * DAY_MS
  if (lowering && earliest !== null && earliest < cutoff) {
    const ok = window.confirm(
      t('settings.retention.confirmLower', { from: formatDate(earliest), to: formatDate(cutoff) }),
    )
    if (!ok) return
  }
  update.mutate(days, {
    onSuccess: () => toast.success(lowering ? t('settings.retention.lowered') : t('settings.retention.updated')),
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  })
}
</script>

<template>
  <section class="space-y-3" aria-labelledby="usage-retention-heading">
    <div>
      <h2 id="usage-retention-heading" class="text-sm font-semibold" :data-setting-key="'settings.retention.title'">{{ t('settings.retention.title') }}</h2>
      <p class="mt-1 text-xs text-muted-foreground">
        {{ t('settings.retention.description') }}
      </p>
    </div>
    <div class="flex items-center justify-between gap-4 rounded-lg border border-border p-4">
      <div>
        <span class="block text-sm font-medium" :data-setting-key="'settings.retention.keep'">{{ t('settings.retention.keep') }}</span>
        <span class="block text-xs text-muted-foreground">
          <template v-if="retention?.earliestHour">{{ t('settings.retention.oldest', { date: formatDate(retention.earliestHour) }) }}</template>
          <template v-else>{{ t('settings.retention.none') }}</template>
        </span>
      </div>
      <PillSelect :model-value="current" :options="OPTIONS" align="end" :disabled="update.isPending.value" @update:model-value="choose" />
    </div>
    <p v-if="pending" class="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs" role="status">
      {{ t('settings.retention.pending', pending) }}
    </p>
  </section>
</template>
