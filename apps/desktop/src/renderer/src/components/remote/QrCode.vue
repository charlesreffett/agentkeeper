<script setup lang="ts">
import { computed } from 'vue'
import { encode } from 'uqr'

const props = defineProps<{ value: string; label: string }>()

const code = computed(() => encode(props.value, { ecc: 'M', border: 4 }))
const path = computed(() => code.value.data
  .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
  .join(''))
</script>

<template>
  <!-- Scanners need dark modules on a light field, whatever the theme. -->
  <svg
    :viewBox="`0 0 ${code.size} ${code.size}`"
    role="img"
    :aria-label="label"
    shape-rendering="crispEdges"
    class="size-56 rounded-md bg-white"
  ><path :d="path" fill="#000" /></svg>
</template>
