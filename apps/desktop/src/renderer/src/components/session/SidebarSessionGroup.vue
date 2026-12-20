<script setup lang="ts">
import { ChevronRight } from '@/components/icons/app-icons'
import SessionAttentionBadge from '@/components/session/SessionAttentionBadge.vue'
import SidebarSessionRow from '@/components/session/SidebarSessionRow.vue'
import type { UnifiedSession } from '@/composables/useUnifiedSessions'

defineProps<{
  sessions: UnifiedSession[]
  activeId: string
  approvalCounts: Map<string, number>
  nested?: boolean
}>()
defineEmits<{ open: [session: UnifiedSession]; remove: [session: UnifiedSession] }>()
</script>

<template>
  <details open class="group/chat-group" :class="{ 'ml-5': nested }" @keydown.stop>
    <summary
      class="flex cursor-pointer list-none items-center gap-1.5 rounded-md px-1.5 py-1 text-sm font-medium hover:bg-accent"
      :title="sessions[0]?.title"
      @click.stop
    >
      <ChevronRight class="size-3.5 shrink-0 text-muted-foreground group-open/chat-group:rotate-90" />
      <span class="flex-1 truncate">{{ sessions[0]?.title }}</span>
      <SessionAttentionBadge :sessions="sessions" :approval-counts="approvalCounts" />
      <span class="pr-1 text-xs tabular-nums text-muted-foreground">{{ sessions.length }}</span>
    </summary>
    <div class="ml-3 border-l pl-1">
      <SidebarSessionRow
        v-for="session in sessions"
        :key="session.localId"
        :session="session"
        :active="session.localId === activeId"
        :approval-count="approvalCounts.get(session.localId)"
        @open="$emit('open', session)"
        @remove="$emit('remove', session)"
      />
    </div>
  </details>
</template>
