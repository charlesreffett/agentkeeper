<script setup lang="ts">
import { t } from '@/i18n'
defineProps<{ active: boolean; label: string; enabled: boolean }>()
defineEmits<{ toggle: [] }>()
const auto = defineModel<boolean>('auto')
const read = defineModel<boolean>('read')
</script>
<template>
  <div class="flex items-center gap-4 px-4 py-1.5 text-xs text-muted-foreground">
    <button
      v-if="enabled"
      :class="active ? 'font-medium text-destructive' : 'hover:text-foreground'"
      @click="$emit('toggle')"
    >
      {{ active ? t('sessions.voiceBar.end') : t('sessions.voiceBar.start') }}
    </button>
    <span v-if="active" aria-live="polite" class="capitalize">{{ label }}</span>
    <label v-if="active"><input type="checkbox" v-model="auto" /> {{ t('sessions.voiceBar.autoSend') }}</label>
    <label v-else><input type="checkbox" v-model="read" /> {{ t('sessions.voiceBar.readReplies') }}</label>
  </div>
</template>
