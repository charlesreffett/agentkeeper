<script setup lang="ts">
import { useUnifiedSessions } from '@/composables/useUnifiedSessions'
import { rawOf, runtimeOf } from '@shared/runtime-identity'
import { computed } from 'vue'
import { useAssignmentActivity } from '@/composables/useAssignmentActivity'
import { assignmentActivitySummary } from '@/lib/assignmentActivity'
import { StatusDot } from '@/components/ui/status-dot'
import { usePendingApprovals } from '@/composables/useApprovals'
import { t } from '@/i18n'
import { agentStatusDot } from '@/lib/sessionDetails'
import { sessionSubagents } from '@/lib/sessionSubagents'
import { useRightPanelStore } from '@/stores/rightPanel'
import { useSessionStore } from '@/stores/sessions'

const { unifiedSessions, open } = useUnifiedSessions()
const sessions = useSessionStore()
const leadId = computed(() => sessions.currentSession?.parentSessionId ?? sessions.currentSession?.localId)
const lead = computed(() => unifiedSessions.value.find(session => session.localId === leadId.value))
const children = computed(() => unifiedSessions.value.filter(child => child.parentSessionId === leadId.value && runtimeOf(child.localId) === runtimeOf(leadId.value!)))
function linkedChat(workerId: string) {
  return unifiedSessions.value.find(child => child.parentSessionId === leadId.value && rawOf(child.localId) === rawOf(workerId))
}
function openLinked(workerId: string) {
  const child = linkedChat(workerId)
  if (child) open(child)
}
const activity = useAssignmentActivity(leadId)
const summary = computed(() => assignmentActivitySummary(
  activity.data.value ?? [],
  new Set([
    ...children.value.filter(child => child.status === 'blocked').map(child => child.localId),
    ...pending.value.filter(approval => children.value.some(child => child.localId === approval.sessionLocalId)).map(approval => approval.sessionLocalId),
  ]),
))
const latestAssignment = computed(() => {
  const rows = new Map<string, NonNullable<typeof activity.data.value>[number]>()
  for (const row of activity.data.value ?? []) {
    const previous = rows.get(row.workerSessionId)
    if (!previous || row.createdAt >= previous.createdAt) rows.set(row.workerSessionId, row)
  }
  return rows
})
const linked = computed(() => [...latestAssignment.value.values()].filter(row => row.remote))
const panel = useRightPanelStore()
const { pending } = usePendingApprovals()
const workers = computed(() => sessions.currentSession ? sessionSubagents(sessions.currentSession, pending.value) : [])
</script>

<template>
  <section class="h-full overflow-auto px-3 py-2" :aria-label="t('sessions.delegation.title')">
    <div v-if="lead" class="sticky top-0 z-10 mb-2 border-b bg-background pb-2">
      <button type="button" class="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm hover:bg-muted" @click="open(lead)">
        <StatusDot :variant="agentStatusDot(lead.status)" />
        <span class="min-w-0 flex-1 truncate">{{ lead.title }}</span>
        <span class="text-xs text-muted-foreground">{{ t(sessions.currentSession?.localId === leadId ? 'sessions.delegation.lead' : 'sessions.delegation.returnToLead') }}</span>
      </button>
      <p v-if="activity.isError.value" class="px-2 text-xs text-destructive" role="status">{{ t('sessions.delegation.activityError') }}</p>
      <p v-else-if="activity.data.value" class="px-2 text-xs text-muted-foreground">
        {{ t('sessions.delegation.summary', summary) }}
      </p>
    </div>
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
      <li v-for="worker in linked" :key="worker.workerSessionId" class="space-y-1 px-2 py-2 text-xs">
        <div class="flex items-center gap-2">
          <button type="button" class="min-w-0 flex-1 truncate text-left text-sm enabled:hover:underline" :disabled="!linkedChat(worker.workerSessionId)" :title="worker.remote?.title" @click="openLinked(worker.workerSessionId)">{{ worker.remote?.title }}</button>
          <span>{{ t(`sessions.delegation.assignmentStatus.${worker.status}`) }}</span>
        </div>
        <p class="break-all text-muted-foreground">{{ worker.remote?.host }} · {{ worker.remote?.profile }} · {{ worker.remote?.harnessId }}</p>
        <div v-if="worker.remote?.code" class="flex flex-wrap items-center gap-x-2 text-muted-foreground">
          <span>{{ t(`sessions.delegation.code.${worker.remote.code.state}`, { count: worker.remote.code.commits ?? 0 }) }}</span>
          <button v-if="worker.remote.code.state === 'ready'" type="button" class="text-foreground underline-offset-2 hover:underline" :title="worker.remote.code.ref" @click="panel.openDiff({ kind: 'range', base: worker.remote.code.base!, head: worker.remote.code.head! })">{{ t('sessions.delegation.code.review') }}</button>
          <span v-if="worker.remote.code.dirty" class="text-amber-600 dark:text-amber-400">{{ t('sessions.delegation.code.dirty') }}</span>
        </div>
        <details v-for="entry in activity.data.value?.filter(r => r.workerSessionId === worker.workerSessionId && r.result)" :key="entry.id">
          <summary class="cursor-pointer">{{ t(`sessions.delegation.assignmentStatus.${entry.status}`) }} · {{ new Date(entry.createdAt).toLocaleString() }}</summary>
          <p class="whitespace-pre-wrap break-words">{{ entry.result }}</p>
        </details>
      </li>
      <li v-for="child in children" :key="child.localId">
        <button type="button" class="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm hover:bg-muted" @click="open(child)">
          <StatusDot :variant="agentStatusDot(child.status)" />
          <span class="min-w-0 flex-1 truncate" :title="child.title">{{ child.title }}</span>
          <span class="shrink-0 text-xs text-muted-foreground">{{ child.harnessId }}<template v-if="child.branch"> · {{ child.branch }}</template></span>
          <span class="shrink-0 text-xs text-muted-foreground">{{ child.status === 'blocked' ? t('sessions.delegation.assignmentStatus.blocked') : latestAssignment.get(child.localId) ? t(`sessions.delegation.assignmentStatus.${latestAssignment.get(child.localId)!.status}`) : t(`sessions.status.${child.status}`) }}</span>
        </button>
        <details v-for="result in (activity.data.value ?? []).filter(row => row.workerSessionId === child.localId && !['queued', 'running'].includes(row.status))" :key="result.id" class="px-2 pb-2 text-xs">
          <summary class="cursor-pointer py-1">{{ t(`sessions.delegation.assignmentStatus.${result.status}`) }} · {{ new Date(result.createdAt).toLocaleString() }}<template v-if="result.status === 'completed' && result.delivery === 'pending'"> · {{ t('sessions.delegation.uncollected') }}</template></summary>
          <p class="whitespace-pre-wrap break-words text-muted-foreground">{{ result.result }}</p>
        </details>
      </li>
    </ul>
  </section>
</template>
