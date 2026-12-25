<script setup lang="ts">
import { computed } from 'vue'
import { t } from '@/i18n'
import { Brain, Check } from '@/components/icons/app-icons'
import PillSelect from '@/components/PillSelect.vue'
import { useModelsQuery } from '@/composables/useModelsQuery'
import { effortLabel } from '@/lib/effortLabel'

const props = withDefaults(defineProps<{
  /** The runtime whose harnesses and models are offered. */
  runtimeId: string
  modelValue: string
  model?: string
  harnessId?: string
  disabled?: boolean
  display?: 'list' | 'field'
}>(), {
  model: '',
  display: 'field',
})

const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const { effortLevelsFor, defaultEffortFor, isLoading } = useModelsQuery(() => props.runtimeId, () => props.harnessId)
const levels = computed(() => effortLevelsFor(props.model))
const defaultLevel = computed(() => defaultEffortFor(props.model))
const selected = computed(() => props.modelValue || defaultLevel.value)
const options = computed(() => levels.value.map(value => ({ value, label: effortLabel(value) })))
</script>

<template>
  <p v-if="!levels.length && !isLoading" class="text-xs text-muted-foreground" :class="{ 'px-2 py-1.5': display === 'list' }">
    {{ t('sessions.effort.notSupported') }}
  </p>
  <div v-else-if="levels.length && display === 'list'" role="group" :aria-label="t('sessions.effort.tooltip')">
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      :disabled="disabled"
      :aria-pressed="option.value === selected"
      class="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
      @click="emit('update:modelValue', option.value)"
    >
      <span class="min-w-0 flex-1 truncate">{{ option.label }}</span>
      <span v-if="option.value === defaultLevel" class="shrink-0 text-xs text-muted-foreground">{{ t('sessions.default') }}</span>
      <Check v-if="option.value === selected" class="size-4 shrink-0 text-primary" />
    </button>
  </div>
  <div
    v-else-if="levels.length"
    class="flex h-10 w-full shrink-0 items-center gap-2 rounded-md border border-input bg-background px-3"
  >
    <Brain :size="15" class="shrink-0 text-muted-foreground" aria-hidden="true" />
    <PillSelect
      :model-value="modelValue"
      :options="options"
      :disabled="disabled"
      trigger-class="min-w-0 flex-1 justify-between text-sm"
      @update:model-value="emit('update:modelValue', $event)"
    />
  </div>
</template>
