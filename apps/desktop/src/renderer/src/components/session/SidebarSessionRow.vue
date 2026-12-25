<script setup lang="ts">
import { Trash2 } from '@/components/icons/app-icons'
import MachineLabel from '@/components/MachineLabel.vue'
import { StatusDot } from '@/components/ui/status-dot'
import type { UnifiedSession } from '@/composables/useUnifiedSessions'
import { t } from '@/i18n'
import { formatRelativeTime } from '@/lib/format'
import { agentStatusDot } from '@/lib/sessionDetails'

defineProps<{
  session: UnifiedSession
  active: boolean
  approvalCount?: number
  nested?: boolean
}>()
defineEmits<{ open: []; remove: [] }>()
</script>

<template>
  <div class="group relative flex items-center" :class="{ 'pl-5': nested }" data-testid="session-row" :data-session-id="session.localId" :data-offline="session.offline || undefined">
    <button
      type="button"
      class="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-[5px] text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
      :class="active ? 'bg-accent text-accent-foreground' : 'text-foreground/90 hover:bg-accent hover:text-accent-foreground'"
      @click="$emit('open')"
    >
      <StatusDot :variant="agentStatusDot(session.status)" :class="session.offline && 'opacity-40'" />
      <span class="min-w-0 flex-1">
        <span class="block truncate text-sm" :class="session.offline && 'opacity-60'">{{ session.title }}</span>
        <MachineLabel :of="session.localId" class="flex max-w-full" />
      </span>
      <span
        v-if="approvalCount"
        class="shrink-0 rounded-full bg-amber-500/15 px-1.5 text-[10px] font-medium tabular-nums text-amber-700 dark:text-amber-300"
        :title="t('sessions.approval.awaiting')"
        :aria-label="t('sessions.approval.awaiting')"
      >{{ approvalCount }}</span>
      <span class="shrink-0 text-[10px] tabular-nums text-muted-foreground/60 group-hover:invisible">{{ formatRelativeTime(session.lastActivityAt) }}</span>
    </button>
    <button
      v-if="!session.offline"
      type="button"
      class="absolute right-1 top-1/2 hidden size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-background/80 hover:text-destructive group-hover:flex"
      :aria-label="t('sessions.sidebar.deleteItem', { title: session.title })"
      :title="t('sessions.sidebar.deleteItem', { title: session.title })"
      @click.stop="$emit('remove')"
    >
      <Trash2 class="size-3.5" />
    </button>
  </div>
</template>
