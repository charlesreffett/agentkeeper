<script setup lang="ts">
import { computed } from 'vue'
import { Gauge } from '@/components/icons/app-icons'
import type { WindowPace } from '@/lib/usagePace'

const props = defineProps<{ pace: WindowPace | null }>()

const R = 8
const C = 2 * Math.PI * R
const dash = computed(() => (props.pace ? (Math.min(100, props.pace.used) / 100) * C : 0))
const stroke = computed(() =>
  props.pace?.severity === 'critical' ? 'stroke-destructive' : props.pace?.severity === 'warning' ? 'stroke-warning' : 'stroke-current',
)
</script>

<template>
  <span class="relative inline-flex size-5 items-center justify-center">
    <Gauge v-if="!pace" class="size-5" />
    <svg v-else viewBox="0 0 20 20" class="size-5 -rotate-90" aria-hidden="true">
      <circle cx="10" cy="10" :r="R" fill="none" class="stroke-current opacity-25" stroke-width="2.5" />
      <circle
        cx="10"
        cy="10"
        :r="R"
        fill="none"
        :class="stroke"
        stroke-width="2.5"
        stroke-linecap="round"
        :stroke-dasharray="`${dash} ${C}`"
      />
    </svg>
    <span
      v-if="pace && pace.severity !== 'normal'"
      class="absolute -right-0.5 -top-0.5 size-1.5 rounded-full"
      :class="pace.severity === 'critical' ? 'bg-destructive' : 'bg-warning'"
    />
  </span>
</template>
