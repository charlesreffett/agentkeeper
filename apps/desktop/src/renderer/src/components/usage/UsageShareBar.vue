<script setup lang="ts">
import { computed } from 'vue'
import { formatPercent } from '@/lib/usageFormat'

export interface ShareSegment {
  key: string
  label: string
  value: number
  color: string
  detail?: string
}

const props = defineProps<{ label: string; segments: ShareSegment[] }>()

const total = computed(() => props.segments.reduce((s, x) => s + x.value, 0))
const visible = computed(() => props.segments.filter((s) => s.value > 0))
</script>

<template>
  <figure class="flex flex-col gap-2">
    <figcaption class="text-xs text-muted-foreground">{{ label }}</figcaption>
    <div v-if="total > 0" class="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full" role="img" :aria-label="`${label}: ${visible.map((s) => `${s.label} ${formatPercent(s.value / total)}`).join(', ')}`">
      <div
        v-for="s in visible"
        :key="s.key"
        class="h-full min-w-0.5 first:rounded-l-full last:rounded-r-full"
        :style="{ flexGrow: s.value, flexBasis: 0, background: s.color }"
        :title="`${s.label}: ${formatPercent(s.value / total)}${s.detail ? ` · ${s.detail}` : ''}`"
      />
    </div>
    <div v-else class="h-2.5 w-full rounded-full bg-muted" />
    <ul class="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      <li v-for="s in visible" :key="s.key" class="flex items-center gap-1.5">
        <span class="size-2 rounded-sm" :style="{ background: s.color }" />
        <span class="text-muted-foreground">{{ s.label }}</span>
        <span class="tabular-nums text-foreground">{{ formatPercent(s.value / total) }}</span>
      </li>
    </ul>
  </figure>
</template>
