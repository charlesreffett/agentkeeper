<template>
  <div class="p-4 flex flex-col gap-4">
    <!-- Header -->
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-semibold text-foreground">{{ t('agencies.connectionPanel.connection') }}</h2>
      <button
        class="text-muted-foreground hover:text-foreground transition-colors text-lg leading-none"
        @click="emit('close')"
        :title="t('common.action.close')"
      >
        ×
      </button>
    </div>

    <!-- Direction display -->
    <div class="flex items-center gap-2 font-mono text-sm">
      <span class="text-foreground">{{ edge.source }}</span>
      <span class="text-muted-foreground">→</span>
      <span class="text-foreground">{{ edge.target }}</span>
    </div>

<!-- Actions -->
    <div class="space-y-2">
      <button
        class="w-full text-xs bg-secondary hover:bg-secondary/80 text-secondary-foreground rounded px-3 py-1.5 transition-colors text-left flex items-center gap-2"
        @click="emit('flip')"
      >
        <span>⇄</span>
        {{ t('agencies.connectionPanel.flipDirection') }}
      </button>

      <button
        class="w-full text-xs bg-destructive/20 hover:bg-destructive/40 text-destructive hover:text-destructive/80 border border-destructive/30 rounded px-3 py-1.5 transition-colors text-left"
        @click="emit('remove')"
      >
        {{ t('agencies.connectionPanel.removeConnection') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import type { GraphEdge } from '../graph/types'
import type { Agency } from '../../../../shared/ipc-contract'

defineProps<{
  edge: GraphEdge
  agency: Agency
}>()

const emit = defineEmits<{
  (e: 'flip'): void
  (e: 'remove'): void
  (e: 'close'): void
}>()
</script>
