<script setup lang="ts">
import { computed } from 'vue'
import { t } from '@/i18n'
import {
  PanelRight,
  SquareTerminal,
} from '@/components/icons/app-icons'
import { Button } from '@/components/ui/button'
import ReaderControls from '@/components/ReaderControls.vue'
import { HintTooltip } from '@/components/ui/tooltip'
import { shortcut, useShortcut, withShortcut } from '@/composables/useShortcuts'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { useRightPanelStore } from '@/stores/rightPanel'
import { useTerminalStore } from '@/stores/terminalStore'
import { cn } from '@/lib/utils'
import { useRoute } from 'vue-router'
import { isSessionRoute, isSettingsRoute } from '@/lib/settingsShell'

const rightPanel = useRightPanelStore()
const terminalStore = useTerminalStore()
const route = useRoute()

const isMacOS = computed(() => navigator.userAgent.includes('Macintosh'))
const isSettings = computed(() => isSettingsRoute(route.path))
const hasRightPanel = computed(() => isSessionRoute(route.path) && !!rightPanel.sessionId)

function toggleTerminal() {
  if (isSettings.value) return
  if (!hasRightPanel.value) return terminalStore.toggle()
  if (rightPanel.paneVisible('terminal')) rightPanel.closeTab('terminal')
  else rightPanel.reveal('terminal')
}
useShortcut('terminal', toggleTerminal)
</script>

<template>
  <header class="relative h-11 border-b bg-background flex items-center pr-3 gap-2 shrink-0" :class="isMacOS ? 'pl-[76px]' : 'pl-2'" style="-webkit-app-region: drag">
    <SidebarTrigger style="-webkit-app-region: no-drag" />

    <div class="min-w-0 flex-1" />
    <div id="workspace-header" class="pointer-events-none absolute inset-0 overflow-hidden" />
    <!-- Right side -->
    <div data-app-header-actions class="relative z-10 ml-auto flex items-center gap-1 bg-background">
      <ReaderControls />
      <!-- Terminal toggle -->
      <Button
        v-if="!isSettings"
        variant="ghost"
        size="icon"
        :aria-label="t('shell.header.toggleTerminal')"
        :class="cn('h-7 w-7', (hasRightPanel ? rightPanel.paneVisible('terminal') : terminalStore.isOpen) && 'bg-accent text-accent-foreground')"
        style="-webkit-app-region: no-drag"
        :title="withShortcut(t('shell.header.toggleTerminal'), 'terminal')"
        @click="toggleTerminal"
      >
        <SquareTerminal class="h-4 w-4" />
      </Button>
      <!-- Right panel toggle -->
      <HintTooltip v-if="hasRightPanel" :label="t('shell.header.toggleRightPanel')" :shortcut="shortcut('toggle')" side="bottom" align="end">
        <Button
          variant="ghost"
          size="icon"
          :aria-label="t('shell.header.toggleRightPanel')"
          :aria-pressed="rightPanel.open"
          :class="cn('h-7 w-7', rightPanel.open && 'bg-accent text-accent-foreground')"
          style="-webkit-app-region: no-drag"
          @click="rightPanel.open = !rightPanel.open"
        >
          <PanelRight class="h-4 w-4" />
        </Button>
      </HintTooltip>
    </div>
  </header>
</template>
