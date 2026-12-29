<script setup lang="ts">
import { useShortcut, useShortcutDispatcher } from '@/composables/useShortcuts'
import { onMounted, onBeforeUnmount } from 'vue'
import { t } from '@/i18n'
import { RouterView, useRoute, useRouter } from 'vue-router'
import { openSettings } from '@/lib/settingsNavigation'
import { globalSearchOpen } from '@/composables/useGlobalSearch'
import Sidebar from '@/components/Sidebar.vue'
import SettingsSidebar from '@/components/SettingsSidebar.vue'
import AppHeader from '@/components/AppHeader.vue'
import BrowserPages from '@/components/browser/BrowserPages.vue'
import TerminalPanel from '@/components/TerminalPanel.vue'
import { computed } from 'vue'
import { SidebarProvider, SidebarInset } from '@/components/ui/sidebar'
import { useSessionStore } from '@/stores/sessions'
import { useRightPanelStore } from '@/stores/rightPanel'
import { watch } from 'vue'
import { useTerminalStore } from '@/stores/terminalStore'
import { isGeneralProject } from '@shared/ipc-contract'
import { isSessionRoute, isSettingsRoute } from '@/lib/settingsShell'
import { useLinkRouting } from '@/composables/useLinkRouting'
import { useUpdateAnnouncements } from '@/composables/useUpdates'

import { useTerminalSessions } from '@/stores/terminalSessions'
const continuity = useTerminalSessions()
let poll: ReturnType<typeof setInterval>
function syncOwners() {
  void continuity.sync().catch(error => console.warn(error))
}
onMounted(() => {
  syncOwners()
  poll = setInterval(() => {
    if (continuity.owners.length && !continuity.pending.size) syncOwners()
  }, 1500)
})
onBeforeUnmount(() => clearInterval(poll))

const sessionStore = useSessionStore()
const terminalStore = useTerminalStore()
const rightPanel = useRightPanelStore()
watch(() => terminalStore.isOpen, (open) => {
  if (open && isSessionRoute(route.path)) rightPanel.reveal('terminal')
})
const route = useRoute()
useUpdateAnnouncements()
const isSettings = computed(() => isSettingsRoute(route.path))

useLinkRouting(() => isSessionRoute(route.path))

// The terminal follows the active session's context, not an app-wide focus.
const activeProjectPath = computed(() => {
  const p = sessionStore.currentSession?.worktreePath ?? sessionStore.currentSession?.projectPath
  return p && !isGeneralProject(p) ? p : ''
})
const activeProjectName = computed(() => activeProjectPath.value.split('/').pop() || t('shell.terminal.title'))

const router = useRouter()
useShortcutDispatcher()
useShortcut('newTab', () => terminalStore.addTab(activeProjectName.value))
for (const id of ['settings', 'shortcuts'] as const) {
  useShortcut(id, () => {
    globalSearchOpen.value = false
    void openSettings(router, route, id === 'settings' ? '/settings/general' : '/settings/shortcuts')
  })
}
useShortcut('zoomIn', () => window.agentkeeper.settings.stepFontSize(1))
useShortcut('zoomOut', () => window.agentkeeper.settings.stepFontSize(-1))
useShortcut('actualSize', () => window.agentkeeper.settings.stepFontSize('reset'))
</script>

<template>
  <SidebarProvider
    class="h-screen overflow-hidden flex-col"
    :style="{ '--sidebar-width': '14rem', '--sidebar-width-icon': '4rem' }"
  >
    <AppHeader />
    <div class="relative flex flex-1 min-h-0 overflow-clip [transform:translateZ(0)]">
      <SettingsSidebar v-if="isSettings" />
      <Sidebar v-else />
      <SidebarInset class="flex flex-col overflow-hidden min-h-0">
        <div class="flex flex-col flex-1 min-h-0">
          <div class="flex-1 min-h-0 overflow-hidden">
            <RouterView />
          </div>
          <TerminalPanel v-if="terminalStore.isOpen && !isSettings && !isSessionRoute(route.path)" />
        </div>
      </SidebarInset>
      <BrowserPages />
    </div>
  </SidebarProvider>
</template>
