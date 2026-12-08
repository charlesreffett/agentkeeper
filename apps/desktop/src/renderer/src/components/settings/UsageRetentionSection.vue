<script setup lang="ts">
import { computed } from 'vue'
import { toast } from 'vue-sonner'
import PillSelect from '@/components/PillSelect.vue'
import { useUsageRetention } from '@/composables/useUsage'

const DAY_MS = 86_400_000
const OPTIONS = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '1 year' },
  { value: 'forever', label: 'Forever' },
]

const { retention, update } = useUsageRetention()

const formatDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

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
      `Usage from ${formatDate(earliest)} to ${formatDate(cutoff)} will be hidden now and permanently deleted in 7 days.\n\n`
      + 'Raise the setting again before then to keep it. After deletion, usage whose transcripts are gone '
      + '(Claude Code removes transcripts after 30 days by default) cannot be rebuilt.',
    )
    if (!ok) return
  }
  update.mutate(days, {
    onSuccess: () => toast.success(lowering ? 'Usage retention lowered' : 'Usage retention updated'),
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  })
}
</script>

<template>
  <section class="space-y-3" aria-labelledby="usage-retention-heading">
    <div>
      <h2 id="usage-retention-heading" class="text-sm font-semibold">Usage history</h2>
      <p class="mt-1 text-xs text-muted-foreground">
        How long the Usage view keeps token and cost history. Harness transcripts are read in place; only the totals are stored, a few MB per 90 days.
      </p>
    </div>
    <div class="flex items-center justify-between gap-4 rounded-lg border border-border p-4">
      <div>
        <span class="block text-sm font-medium">Keep usage history</span>
        <span class="block text-xs text-muted-foreground">
          <template v-if="retention?.earliestHour">Oldest stored usage: {{ formatDate(retention.earliestHour) }}</template>
          <template v-else>No usage stored yet</template>
        </span>
      </div>
      <PillSelect :model-value="current" :options="OPTIONS" align="end" :disabled="update.isPending.value" @update:model-value="choose" />
    </div>
    <p v-if="pending" class="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs" role="status">
      Usage from {{ pending.from }} to {{ pending.to }} is hidden and will be deleted on {{ pending.on }}. Raise the setting before then to keep it.
    </p>
  </section>
</template>
