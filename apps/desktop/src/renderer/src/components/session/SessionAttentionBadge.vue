<script setup lang="ts">
import { computed } from 'vue'
import type { UnifiedSession } from '@/composables/useUnifiedSessions'
import { sessionAttention } from '@/lib/sessionAttention'
import { t } from '@/i18n'
const props = defineProps<{ sessions: UnifiedSession[]; approvalCounts: Map<string, number> }>()
const attention = computed(() => sessionAttention(props.sessions, props.approvalCounts))
const label = computed(() => `${t('sessions.sidebar.needsAttention', { count: attention.value.count })}: ${attention.value.names}`)
</script>

<template>
  <span v-if="attention.count" class="shrink-0 max-w-32 truncate rounded bg-amber-500/15 px-1.5 text-[10px] text-amber-700 dark:text-amber-300" :title="label" :aria-label="label" role="status">
    {{ t('sessions.sidebar.needsAttention', { count: attention.count }) }} · {{ attention.names }}
  </span>
</template>
