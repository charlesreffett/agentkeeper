<script setup lang="ts">
import { useUnifiedSessions } from '@/composables/useUnifiedSessions'
import { computed } from 'vue'
import { Users } from '@/components/icons/app-icons'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { sessionSubagents } from '@/lib/sessionSubagents'
import { useRightPanelStore } from '@/stores/rightPanel'
import type { LiveSession } from '@/stores/sessions'
import type { Approval } from '@shared/ipc-contract'

const props = defineProps<{ session: LiveSession; pending: Approval[] }>()
const panel = useRightPanelStore()
const { unifiedSessions, persistedSessions } = useUnifiedSessions()
const hasLinkedWorkers = computed(() => persistedSessions.value.some(session =>
  session.localId === props.session.localId && session.remoteChildren?.length,
))
const workers = computed(() => [...sessionSubagents(props.session, props.pending), ...unifiedSessions.value.filter(child => child.parentSessionId === props.session.localId)])
const active = computed(() => workers.value.filter(({ status }) => status === 'running' || status === 'starting').length)
const waiting = computed(() => workers.value.filter(({ status }) => status === 'blocked').length)
</script>

<template>
  <Button v-if="workers.length || hasLinkedWorkers" type="button" variant="ghost" size="sm" class="gap-1.5 px-2" @click="panel.openSubagents()">
    <Users class="size-3.5 shrink-0" />
    <span>{{ t('sessions.delegation.title') }}</span>
    <span v-if="active" class="text-muted-foreground">{{ t('sessions.delegation.activeCount', { count: active }) }}</span>
    <span v-if="waiting" class="font-semibold text-amber-600 dark:text-amber-400">{{ t('sessions.delegation.waitingCount', { count: waiting }) }}</span>
  </Button>
</template>
