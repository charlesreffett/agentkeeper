<script setup lang="ts">
import type { ResponseLanguage } from '@shared/session-language'
import { Globe } from '@/components/icons/app-icons'
import SessionControlPicker from '@/components/SessionControlPicker.vue'
import { useSessionLanguage } from '@/composables/useSessionLanguage'
import { t } from '@/i18n'

const props = defineProps<{ runtimeId: string; modelValue: ResponseLanguage; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: ResponseLanguage] }>()
const { languageOptions } = useSessionLanguage(() => props.runtimeId)
</script>

<template>
  <SessionControlPicker
    :model-value="modelValue"
    :label="t('sessions.language.label')"
    :options="languageOptions"
    :disabled="disabled"
    @update:model-value="emit('update:modelValue', $event as ResponseLanguage)"
  >
    <template #icon><Globe class="size-3.5 shrink-0" /></template>
  </SessionControlPicker>
</template>
