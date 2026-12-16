<script setup lang="ts">
import {normalizeVoice} from "@shared/voice-settings"
import { DEFAULT_BROWSER_SETTINGS } from '@shared/browser'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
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
import { isGeneralProject, type AppSettings } from '@shared/ipc-contract'
import { CODE_FONT_SIZE, DEFAULT_THEMES, UI_FONT_SIZE } from '@shared/theme'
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
  else if (rightPanel.open && rightPanel.files.some((file) => file.id === rightPanel.activeTab)) rightPanel.closeTab(rightPanel.activeTab)
  else return false
  return true
})
const { invalidateAll } = useUnifiedSessions()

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

const settings = ref<AppSettings>({
 voice:normalizeVoice(),
  browser: DEFAULT_BROWSER_SETTINGS,
  locale: 'en',
  localeChosen: false,
  regionalFormat: 'match',
  defaultSessionLanguage: 'app',
  pluginDeveloperMode: false,
  defaultModel: 'default',
  defaultEffort: 'medium',
  defaultUseWorktree: false,
  composerPredictionsEnabled: false,
  midTurnDelivery: 'queue',
  taskCleanupTrigger: 'ask',
  sessionExpiryEnabled: false,
  sessionExpiryDays: 14,
  usageRetentionDays: 90,
  usagePendingPruneAfter: null,
  theme: 'dark',
  themes: DEFAULT_THEMES,
  uiFontSize: UI_FONT_SIZE.default,
  codeFontSize: CODE_FONT_SIZE.default,
  translucentSidebar: false,
  pointerCursors: true,
  notifications: 'all',
  notificationSound: 'chime',
  mcpServers: [],
  harnessUpdateChecks: true,
})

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
      @collapse="setLeftCollapsed(true)"
      @expand="setLeftCollapsed(false)"
    />

    <!-- ── Center column ─────────────────────────────────────────────────── -->
    <div data-rail-space class="rail-space relative flex min-w-0 flex-1 overflow-hidden">
      <FloatingChat :floating="floating" :session-id="id">
        <LiveSessionView
          v-if="sessionExists"
          :live-id="id"
          :floating="floating"
          :composer-predictions-enabled="settings.composerPredictionsEnabled"
          :mid-turn-delivery="settings.midTurnDelivery"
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
      <RightPanel v-if="sessionExists && rightPanel.open" :project-path="repositoryPath" />
    </div>
  </div>
</template>

<style scoped>
.rail-space {
  /* Both axes: the floating chat's height is a share of this one's. */
  container: rail-space / size;
}
</style>
