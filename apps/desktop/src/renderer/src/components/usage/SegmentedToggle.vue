<script setup lang="ts" generic="T extends string | number">
defineProps<{
  options: ReadonlyArray<{ value: T; label: string; title?: string }>
  label: string
}>()
const model = defineModel<T>({ required: true })
</script>

<template>
  <div role="radiogroup" :aria-label="label" class="inline-flex h-8 items-center rounded-md border border-border bg-muted/40 p-0.5">
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      role="radio"
      :aria-checked="model === option.value"
      :title="option.title"
      class="h-full rounded px-2.5 text-xs font-medium tabular-nums text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      :class="model === option.value ? 'bg-background text-foreground shadow-sm' : ''"
      @click="model = option.value"
    >
      {{ option.label }}
    </button>
  </div>
</template>
