<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { useRoute, useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import LiveSessionView from '@/views/LiveSessionView.vue'
import FloatingChat from '@/components/session/FloatingChat.vue'
import RightPanel from '@/components/RightPanel.vue'
import SessionsSidebar from '@/components/session/SessionsSidebar.vue'
import SessionsWelcome from '@/views/SessionsWelcome.vue'
import { useRightPanelStore } from '@/stores/rightPanel'
import { useRailShortcuts } from '@/composables/useRailShortcuts'
import { useSessionStore } from '@/stores/sessions'
import { useUnifiedSessions } from '@/composables/useUnifiedSessions'
import { defaultModelFor } from '@/composables/useModelMemory'
import { isGeneralProject } from '@shared/ipc-contract'
import { useSettingsQuery } from '@/composables/useSettingsQuery'
import { queryKeys } from '@/lib/queryKeys'
import { t } from '@/i18n'

const route = useRoute()
const router = useRouter()
const sessionStore = useSessionStore()
const rightPanel = useRightPanelStore()
// General (no-project) sessions have no repository to inspect.
const repositoryPath = computed(() => {
  const path = sessionStore.currentSession?.worktreePath ?? sessionStore.currentSession?.projectPath
  return path && !isGeneralProject(path) ? path : ''
})
useRailShortcuts((action) => {
  if (!sessionExists.value) return false
  if (action === 'toggle') rightPanel.open = !rightPanel.open
  else if (action === 'focus') rightPanel.toggleFocus()
  else if (action !== 'close') rightPanel.reveal(action)
  else if (rightPanel.open && rightPanel.canCloseActiveTab) rightPanel.closeTab(rightPanel.activeTab)
  else return false
  return true
})
const { invalidateAll, unifiedSessions } = useUnifiedSessions()

const id = computed(() => (route.params.id as string) ?? '')

// ── Rail collapse (persisted via localStorage) ──────────────────────────────

const PANEL_KEY = 'agentkeeper.ui.panels'

function readPanelCollapsed(name: string, defaultValue: boolean): boolean {
  try {
    const v = localStorage.getItem(`${PANEL_KEY}.${name}`)
    return v === null ? defaultValue : v === 'true'
  } catch {
    return defaultValue
  }
}

function writePanelCollapsed(name: string, value: boolean) {
  try {
    localStorage.setItem(`${PANEL_KEY}.${name}`, String(value))
  } catch {
    // non-fatal
  }
}

const leftCollapsed = ref(readPanelCollapsed('left', false))

function setLeftCollapsed(v: boolean) {
  leftCollapsed.value = v
  writePanelCollapsed('left', v)
}

// ── Session loading ──────────────────────────────────────────────────────────

const { settings } = useSettingsQuery()
const queryClient = useQueryClient()
const railSpace = ref<HTMLElement | null>(null)

function roomForSplit() {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  return !!railSpace.value && railSpace.value.getBoundingClientRect().width >= 40 * rem
}

watch(() => sessionStore.latestSubagentLaunch, (launch) => {
  if (settings.value?.sessionOrchestrationEnabled !== true || launch?.sessionId !== id.value) return
  rightPanel.showAutomaticSubagents(launch.sessionId, { canSplit: roomForSplit(), hasRepository: !!repositoryPath.value })
}, { flush: 'sync' })

watch(() => unifiedSessions.value.filter(child => child.parentSessionId === id.value).map(child => child.localId), (children, previous) => {
  if (settings.value?.sessionOrchestrationEnabled !== true || !id.value || !previous?.length && !children.length) return
  if (children.some(child => !previous?.includes(child))) {
    rightPanel.showAutomaticSubagents(id.value, { canSplit: roomForSplit(), hasRepository: !!repositoryPath.value })
  }
})

watch([() => settings.value?.sessionOrchestrationEnabled, () => rightPanel.sessionId], ([enabled]) => {
  if (enabled === false && rightPanel.opened.some((tab) => tab.kind === 'subagents')) rightPanel.closeTab('subagents')
}, { immediate: true })

watch([() => rightPanel.autoDiffCandidate, id, repositoryPath], async ([candidate, routeId, path], [previous], onCleanup) => {
  if (!candidate || candidate === previous || candidate.id !== routeId || !path || !roomForSplit()) return
  let stale = false
  onCleanup(() => { stale = true })
  const source = { kind: 'uncommitted' } as const
  try {
    const options = settings.value ?? await queryClient.fetchQuery({
      queryKey: queryKeys.settings.app(),
      queryFn: () => window.agentkeeper.settings.get(),
    })
    if (stale || options?.autoOpenDiff !== true) return
    const diff = await queryClient.fetchQuery({
      queryKey: queryKeys.diffs.source(path, source),
      queryFn: () => window.agentkeeper.diffs.get(path, source),
    })
    if (!stale && settings.value?.autoOpenDiff !== false && diff.files.length && roomForSplit()) {
      rightPanel.showAutomaticDiff(candidate.id)
    }
  } catch {
    // A failed diff should not interrupt the session.
  }
}, { flush: 'sync' })

const loading = ref(false)

const sessionExists = computed(() => !!id.value && !!sessionStore.getSession(id.value))

const floating = computed(() => sessionExists.value && rightPanel.focused)

async function ensureSession(localId: string) {
  if (!localId || sessionStore.getSession(localId)) return
  loading.value = true
  try {
    const result = await window.agentkeeper.sessions.getByLocalId(localId)
    if (result) sessionStore.openPersisted(result)
  } finally {
    loading.value = false
  }
}

// No session selected → default to a draft for the current project. The draft
// is created/focused in-memory and we land on it instead of a landing page.
const preparingDraft = ref(false)

async function focusDraftForCurrentProject() {
  if (id.value) return
  preparingDraft.value = true
  try {
    // Context is a per-session choice made in the compose header — default a
    // fresh draft to no project (it gets one from the picker when started).
    const settingsNow = await window.agentkeeper.settings.get()
    const localId = sessionStore.createOrFocusDraft({
      projectPath: null,
      defaultModel: defaultModelFor(settingsNow, settingsNow.harnessId),
      defaultEffort: settingsNow.defaultEffort,
      defaultUseWorktree: settingsNow.defaultUseWorktree,
      defaultHarnessId: settingsNow.harnessId,
    })
    void router.replace(`/sessions/${localId}`)
  } finally {
    preparingDraft.value = false
  }
}

watch(id, (v) => {
  if (v) void ensureSession(v)
  else void focusDraftForCurrentProject()
}, { immediate: true })

onMounted(async () => {
  settings.value = await window.agentkeeper.settings.get()
})

// When the active session disappears (deleted/terminated elsewhere), fall back
// to the no-selection welcome state instead of a dead "not found" screen.
const notFound = computed(() => !!id.value && !sessionExists.value && !loading.value)

watch(notFound, (m) => {
  if (m) void router.replace('/sessions')
})

// Sessions created/deleted elsewhere (mobile, agency orchestrator) aren't
// reflected in any query cache — refetch so the rail stays in sync.
let unsubSessionCreated: (() => void) | null = null
let unsubSessionDeleted: (() => void) | null = null

onMounted(() => {
  unsubSessionCreated = window.agentkeeper.sessions.onCreated(() => invalidateAll())
  unsubSessionDeleted = window.agentkeeper.sessions.onDeleted(() => invalidateAll())
})

onUnmounted(() => {
  unsubSessionCreated?.(); unsubSessionCreated = null
  unsubSessionDeleted?.(); unsubSessionDeleted = null
})
</script>

<template>
  <div class="h-full flex overflow-hidden">
    <!-- ── Left column: Sessions rail ────────────────────────────────────── -->
    <SessionsSidebar
      :collapsed="leftCollapsed"
      :active-id="id"
      :session-orchestration-enabled="settings?.sessionOrchestrationEnabled"
      @collapse="setLeftCollapsed(true)"
      @expand="setLeftCollapsed(false)"
    />

    <!-- ── Center column ─────────────────────────────────────────────────── -->
    <div ref="railSpace" data-rail-space class="rail-space relative flex min-w-0 flex-1 overflow-hidden">
      <FloatingChat :floating="floating" :session-id="id">
        <LiveSessionView
          v-if="sessionExists"
          :live-id="id"
          :floating="floating"
          :session-orchestration-enabled="settings?.sessionOrchestrationEnabled"
          :composer-predictions-enabled="settings?.composerPredictionsEnabled"
          :mid-turn-delivery="settings?.midTurnDelivery"
        />
        <div
          v-else-if="loading"
          class="h-full flex items-center justify-center text-muted-foreground text-sm"
        >
          {{ t('sessions.workspace.loading') }}
        </div>
        <div
          v-else-if="preparingDraft"
          class="h-full flex items-center justify-center text-muted-foreground text-sm"
        >
          {{ t('sessions.workspace.preparingDraft') }}
        </div>
        <SessionsWelcome v-else-if="!id" />
        <div
          v-else
          class="h-full flex flex-col items-center justify-center gap-4 text-muted-foreground text-sm"
        >
          <p>{{ t('sessions.workspace.notFound') }}</p>
          <Button variant="ghost" size="sm" @click="router.push('/sessions')">
            {{ t('sessions.workspace.back') }}
          </Button>
        </div>
      </FloatingChat>
      <div v-if="sessionExists && rightPanel.open && !rightPanel.focused" class="pane-scrim" aria-hidden="true" @click="rightPanel.open = false" />
      <RightPanel v-if="sessionExists" v-show="rightPanel.open" :project-path="repositoryPath" />
    </div>
  </div>
</template>

<style scoped>
.rail-space {
  /* Both axes: the floating chat's height is a share of this one's. */
  container: rail-space / size;
}
.pane-scrim {
  display: none;
}
@container rail-space (width < 40rem) {
  .pane-scrim {
    display: block;
    position: absolute;
    inset: 0;
    background: rgb(0 0 0 / 0.3);
  }
}
</style>
