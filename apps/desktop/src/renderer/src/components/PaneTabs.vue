<script setup lang="ts">
import { computed } from 'vue'
import { useRightPanelStore } from '@/stores/rightPanel'
import type { RailTabId } from '@/lib/sessionRail'
import { t } from '@/i18n'
import { Plus, X, Maximize2, Minimize2 } from '@/components/icons/app-icons'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
defineProps<{ ids: RailTabId[]; active?: RailTabId; name: (id: RailTabId) => string; focus?: boolean }>()
const store = useRightPanelStore()
const options = computed(() => [
  { id: 'files', name: t('shell.rightPanel.files') }, { id: 'git', name: t('shell.rightPanel.gitChanges') },
  { id: 'diff', name: t('shell.diff.title') }, { id: 'browser', name: t('shell.rightPanel.browser') }, { id: 'terminal', name: t('shell.terminal.title') },
])
</script>
<template>
  <div class="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
    <div class="flex min-w-0 flex-1 items-center overflow-x-auto" :aria-label="t(focus ? 'shell.rightPanel.focusGroup' : 'shell.rightPanel.sideGroup')">
      <div v-for="id in ids" :key="id" class="flex shrink-0 items-center rounded-md" :class="active === id ? 'bg-accent' : 'text-muted-foreground'">
        <button class="max-w-40 truncate rounded-md px-2 py-1 text-xs focus-visible:ring-2 focus-visible:ring-ring" :aria-pressed="active === id" @click="store.activeTab = id">{{ name(id) }}</button>
        <button class="rounded p-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" :aria-label="t(focus ? 'shell.rightPanel.moveSide' : 'shell.rightPanel.moveFocus')" @click="store.movePane(id, !focus)"><component :is="focus ? Minimize2 : Maximize2" class="size-3" /></button>
        <button class="rounded p-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" :aria-label="t('shell.file.closeTab', { name: name(id) })" @click="store.closeTab(id)"><X class="size-3" /></button>
      </div>
    </div>
    <DropdownMenu>
      <DropdownMenuTrigger as-child><button class="rounded p-1.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" :aria-label="t('shell.rightPanel.openPane')" :title="t('shell.rightPanel.openPane')"><Plus class="size-4" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem v-for="option in options" :key="option.id" @select="store.reveal(option.id as RailTabId); store.movePane(option.id as RailTabId, !!focus)">{{ option.name }}</DropdownMenuItem>
        <DropdownMenuItem v-for="tab in [...store.pluginTabs, ...store.closedPluginTabs]" :key="tab.tabId" @select="store.reopenPluginTab(tab.tabId); store.movePane(tab.tabId, !!focus)">{{ tab.label || tab.id }}</DropdownMenuItem>
        <DropdownMenuItem v-if="ids.length" @select="store.moveAll(!focus)">{{ t(focus ? 'shell.rightPanel.moveAllSide' : 'shell.rightPanel.moveAllFocus') }}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
</template>
