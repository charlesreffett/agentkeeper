<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import Transcript from '@/components/transcript/Transcript.vue'
import { StatusDot } from '@/components/ui/status-dot'
import { provideAgentLinks } from '@/composables/useAgentLinks'
import { useAgentTranscript } from '@/composables/useAgentTranscript'
import { agentTabName } from '@/lib/agentName'
import { agentStatusDot } from '@/lib/sessionDetails'
import type { AgentTab } from '@/lib/sessionRail'
import { runtimeOf } from '@shared/runtime-identity'
import { t } from '@/i18n'
import { Search } from '@/components/icons/app-icons'

const props = defineProps<{ tab: AgentTab }>()
const { session, agent, harnessId, status, running, events, loading } = useAgentTranscript(() => props.tab)
const name = computed(() => agentTabName(props.tab, session.value?.agents ?? []))
provideAgentLinks(() => props.tab.agentLocalId)

const streamingUuid = computed(() => (running.value ? events.value.filter((event) => event.role === 'assistant').at(-1)?.uuid : undefined))

const area = ref<HTMLElement | null>(null)
const transcript = ref<InstanceType<typeof Transcript> | null>(null)
const searchPanelHost = ref<HTMLElement | null>(null)
const AT_END = 64
let following = true
function onScroll(offset: number) {
  const metrics = transcript.value?.getScrollMetrics()
  // A hidden tab has no height, which says nothing about where the reader was.
  if (metrics?.viewportSize) following = metrics.scrollSize - offset - metrics.viewportSize < AT_END
}
async function follow() {
  if (!following) return
  await nextTick()
  requestAnimationFrame(() => transcript.value?.scrollToEnd())
}
// A message being written grows in place.
const written = () => events.value.at(-1)?.content.reduce((sum, block) => sum + (block.type === 'text' ? block.text.length : 0), 0)
watch([() => events.value.length, written], follow, { immediate: true })
useResizeObserver(area, follow)
</script>

<template>
  <section class="flex h-full min-h-0 flex-col" :aria-label="name">
    <p class="flex items-center gap-2 border-b px-3 pb-2 text-xs">
      <StatusDot v-if="agent" :variant="agentStatusDot(status)" />
      <span class="min-w-0 truncate font-medium" :title="name">{{ name }}</span>
      <span v-if="agent" class="shrink-0 text-muted-foreground">{{ t(`sessions.status.${status}`) }}</span>
      <button v-if="agent" type="button" class="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" :disabled="!transcript" :title="t('sessions.search.inSession')" :aria-label="t('sessions.search.inSession')" @click="transcript?.openSearch()"><Search class="size-3.5" /></button>
    </p>
    <div ref="searchPanelHost" class="relative z-30 h-0 shrink-0" />
    <p v-if="!agent" class="p-3 text-xs text-muted-foreground">{{ t('shell.agent.gone') }}</p>
    <p v-else-if="!events.length" class="p-3 text-xs text-muted-foreground">{{ loading || running ? t('shell.agent.loading') : t('shell.agent.empty') }}</p>
    <div v-else ref="area" class="min-h-0 flex-1">
      <Transcript
        ref="transcript"
        :search-container="searchPanelHost"
        :events="events"
        :history-session="session?.localId" :older="tab.subagent ? undefined : session?.older?.[tab.agentLocalId]"
        :runtime-id="runtimeOf(tab.agentLocalId)"
        :agent-local-id="tab.subagent ? undefined : tab.agentLocalId"
        :worktree-path="session?.worktreePath ?? session?.projectPath ?? undefined"
        :role-name="name"
        :harness-id="harnessId"
        :streaming-event-uuid="streamingUuid"
        :can-rewrite="false"
        :active="running"
        @scroll="onScroll"
      />
    </div>
  </section>
</template>
