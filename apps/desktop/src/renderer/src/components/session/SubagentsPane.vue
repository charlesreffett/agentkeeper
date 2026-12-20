<script setup lang="ts">
import { useUnifiedSessions } from '@/composables/useUnifiedSessions'
import { computed } from 'vue'
import { StatusDot } from '@/components/ui/status-dot'
import { usePendingApprovals } from '@/composables/useApprovals'
import { t } from '@/i18n'
import { agentStatusDot } from '@/lib/sessionDetails'
import { sessionSubagents } from '@/lib/sessionSubagents'
import { useRightPanelStore } from '@/stores/rightPanel'
import { useSessionStore } from '@/stores/sessions'

const { unifiedSessions, open } = useUnifiedSessions()
const sessions = useSessionStore()
const children = computed(() => unifiedSessions.value.filter(child => child.parentSessionId === sessions.currentSession?.localId))
const panel = useRightPanelStore()
const { pending } = usePendingApprovals()
const workers = computed(() => sessions.currentSession ? sessionSubagents(sessions.currentSession, pending.value) : [])
</script>

<template>
  <section class="h-full overflow-auto px-3 py-2" :aria-label="t('sessions.delegation.title')">
    <ul class="divide-y">
      <li v-for="worker in workers" :key="worker.id">
        <button
          type="button"
          class="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm hover:bg-muted"
          @click="panel.openAgent(worker.target)"
        >
          <StatusDot :variant="agentStatusDot(worker.status)" />
          <span class="min-w-0 flex-1 truncate" :title="worker.name">{{ worker.name }}</span>
          <span class="shrink-0 text-xs text-muted-foreground">{{ t(`sessions.status.${worker.status}`) }}</span>
        </button>
      </li>
      <li v-for="child in children" :key="child.localId">
        <button type="button" class="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm hover:bg-muted" @click="open(child)">
          <StatusDot :variant="agentStatusDot(child.status)" />
          <span class="min-w-0 flex-1 truncate" :title="child.title">{{ child.title }}</span>
          <span class="shrink-0 text-xs text-muted-foreground">{{ child.harnessId }}<template v-if="child.branch"> · {{ child.branch }}</template></span>
          <span class="shrink-0 text-xs text-muted-foreground">{{ t(`sessions.status.${child.status}`) }}</span>
        </button>
      </li>
    </ul>
  </section>
</template>
