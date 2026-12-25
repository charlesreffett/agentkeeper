<template>
  <div class="flex flex-col h-full">
    <div v-if="loading" class="p-4 text-xs text-muted-foreground">{{ t('common.state.loading') }}</div>

    <div
      v-else-if="agencies.length === 0"
      class="p-4 text-xs text-muted-foreground leading-relaxed"
    >
      {{ t('agencies.agencyList.empty') }}
    </div>

    <ul v-else class="flex-1 overflow-y-auto">
      <li
        v-for="a in agencies"
        :key="a.path"
        class="border-b border-border/60 px-3 py-2.5 cursor-pointer transition-colors hover:bg-muted/50"
        :class="selectedPath === a.path ? 'bg-muted' : ''"
        @click="emit('select', a.path)"
      >
        <div class="text-sm font-medium truncate text-foreground">{{ a.name }}</div>
        <SessionAttentionBadge :sessions="unifiedSessions.filter(s => s.agencyName === a.name && runtimeOf(s.localId) === runtimeOf(a.path))" :approval-counts="approvalCounts" />
        <div class="text-xs text-muted-foreground truncate mt-0.5">
          {{ a.description || t('agencies.agencyList.noDescription') }}
        </div>
        <div class="mt-1 flex items-center gap-2 text-[10px]">
          <span class="px-1.5 py-0.5 rounded bg-secondary text-muted-foreground font-mono">
            {{ t(`agencies.scope.${a.scope}`) }}
          </span>
          <span class="text-muted-foreground/60">
            {{ t('agencies.agencyList.roleCount', { count: formatters.number(a.roles.length) }, a.roles.length) }}
          </span>
          <MachineLabel :of="a.path" />
        </div>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import SessionAttentionBadge from '@/components/session/SessionAttentionBadge.vue'
import { useUnifiedSessions } from '@/composables/useUnifiedSessions'
import MachineLabel from '@/components/MachineLabel.vue'
import { runtimeOf } from '@shared/runtime-identity'
import { usePendingApprovals } from '@/composables/useApprovals'
import { t, formatters } from '@/i18n'
import type { Agency } from '../../../../shared/ipc-contract'

const { unifiedSessions } = useUnifiedSessions()
const { countBySession: approvalCounts } = usePendingApprovals()

defineProps<{
  agencies: Agency[]
  selectedPath: string | null
  loading: boolean
}>()

const emit = defineEmits<{
  (e: 'select', path: string): void
}>()
</script>
