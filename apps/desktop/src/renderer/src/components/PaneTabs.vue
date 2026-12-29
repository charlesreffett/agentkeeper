<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { openBrowserTab } from '@/composables/useBrowserTabs'
import { useSessionStore } from '@/stores/sessions'
import { shortcutLabel, withShortcut } from '@/composables/useShortcuts'
import { usePaneOptions } from '@/composables/usePaneOptions'
import { useRightPanelStore } from '@/stores/rightPanel'
import { PANE_REGIONS, type PaneRegion, type RailTabId } from '@/lib/sessionRail'
import { t } from '@/i18n'
import { Plus, X, Maximize2, Minimize2 } from '@/components/icons/app-icons'
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
const props = defineProps<{ ids: RailTabId[]; active?: RailTabId; name: (id: RailTabId) => string; focus?: boolean; region?: PaneRegion; windowDrag?: boolean }>()
const store = useRightPanelStore()
const options = usePaneOptions()
const strip = ref<HTMLElement | null>(null)
watch(() => props.active, async () => {
  await nextTick()
  strip.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
})
async function select(id: RailTabId) {
  store.activeTab = id
  await nextTick()
  const tab = strip.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
  tab?.focus()
  tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
function navigate(event: KeyboardEvent, id: RailTabId) {
  const index = props.ids.indexOf(id)
  const next = event.key === 'ArrowRight' ? (index + 1) % props.ids.length
    : event.key === 'ArrowLeft' ? (index - 1 + props.ids.length) % props.ids.length
    : event.key === 'Home' ? 0 : event.key === 'End' ? props.ids.length - 1 : -1
  if (next < 0) return
  event.preventDefault()
  void select(props.ids[next]!)
}
async function close(id: RailTabId) {
  store.closeTab(id)
  await nextTick()
  const next = strip.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? document.querySelector<HTMLElement>('[data-open-pane]')
  next?.focus()
}
async function open(id: RailTabId) {
  if (id === 'browser') {
    const session = useSessionStore().currentSession
    if (!session) return
    await openBrowserTab(session, 'about:blank')
    return
  }
  if (id === 'subagents') store.openSubagents()
  else if (id.startsWith('plugin:')) store.reopenPluginTab(id as `plugin:${string}:${string}`)
  else store.reveal(id)
}
async function move(id: RailTabId, region: PaneRegion) {
  store.moveToRegion(id, region)
  await nextTick()
  document.getElementById(`pane-tab-${id}`)?.focus()
}
let dragFrame: number | undefined
function endDrag() {
  if (dragFrame !== undefined) cancelAnimationFrame(dragFrame)
  dragFrame = undefined
  store.draggingPane = null
}
onBeforeUnmount(() => {
  if (dragFrame !== undefined) cancelAnimationFrame(dragFrame)
})
function startDrag(event: DragEvent, id: RailTabId) {
  if (!event.dataTransfer) return
  event.dataTransfer.setData('application/x-agentkeeper-pane', id)
  event.dataTransfer.effectAllowed = 'move'
  // Chromium captures the drag image after dragstart returns. Covering a tab
  // inside the workspace before that capture cancels the native drag.
  dragFrame = requestAnimationFrame(() => {
    dragFrame = undefined
    store.draggingPane = id
  })
}
</script>
<template>
  <div class="flex min-w-0 flex-1 items-center gap-1 overflow-hidden" :style="windowDrag ? '-webkit-app-region: drag' : '-webkit-app-region: no-drag'">
    <div ref="strip" role="tablist" class="flex min-w-0 items-center overflow-x-auto" :aria-label="region ? t(`shell.rightPanel.${region}`) : t('shell.rightPanel.sideGroup')">
      <ContextMenu v-for="id in ids" :key="id">
      <ContextMenuTrigger as-child>
      <div style="-webkit-app-region: no-drag" @auxclick.middle.prevent="close(id)" class="flex shrink-0 items-center rounded-md" :class="active === id ? 'bg-accent' : 'text-muted-foreground'">
        <button draggable="true" @dragstart="startDrag($event, id)" @dragend="endDrag" class="cursor-grab max-w-40 truncate rounded-md px-2 py-1 text-xs focus-visible:ring-2 focus-visible:ring-ring" :id="`pane-tab-${id}`" role="tab" :aria-selected="active === id" :aria-controls="`pane-content-${id}`" :tabindex="active === id ? 0 : -1" @keydown="navigate($event, id)" @keydown.delete.prevent="close(id)" @click="select(id)">{{ name(id) }}</button>
        <button class="rounded p-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" :aria-label="t('shell.file.closeTab', { name: name(id) })" @click="close(id)"><X class="size-3" /></button>
      </div>
      </ContextMenuTrigger>
      <ContextMenuContent @close-auto-focus.prevent>
        <ContextMenuItem v-for="target in PANE_REGIONS" :key="target" :disabled="target === region" @select="move(id, target)">{{ t(`shell.rightPanel.${target}`) }}</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem @select="close(id)">
          {{ t('shell.file.closeTab', { name: name(id) }) }}
          <span v-if="id === store.activeTab" class="ml-auto pl-4 text-xs text-muted-foreground" aria-hidden="true">{{ shortcutLabel('close') }}</span>
        </ContextMenuItem>
      </ContextMenuContent>
      </ContextMenu>
    </div>
    <DropdownMenu>
      <DropdownMenuTrigger as-child><button style="-webkit-app-region: no-drag" class="shrink-0 rounded p-1.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" :aria-label="t('shell.rightPanel.openPane')" :title="t('shell.rightPanel.openPane')"><Plus class="size-4" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem v-for="option in options" :key="option.id" @select="open(option.id)">
          {{ option.name }}
          <DropdownMenuShortcut v-if="option.id === 'files' || option.id === 'diff' || option.id === 'terminal'" aria-hidden="true">{{ shortcutLabel(option.id) }}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem v-for="tab in [...store.pluginTabs, ...store.closedPluginTabs]" :key="tab.tabId" @select="open(tab.tabId)">{{ tab.label || tab.id }}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <!-- Tabs drag panes, so a full strip still needs somewhere to grab the window. -->
    <div v-if="windowDrag" data-window-drag-gap class="window-drag min-w-8 flex-1 self-stretch" />
    <button v-if="region" style="-webkit-app-region: no-drag" class="ml-auto shrink-0 rounded p-1.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" :aria-label="t(store.focused ? 'shell.rightPanel.restorePane' : 'shell.rightPanel.expandPane')" :title="withShortcut(t(store.focused ? 'shell.rightPanel.restorePane' : 'shell.rightPanel.expandPane'), 'focus')" :aria-pressed="store.focused && store.expandedRegion === region" @click="store.expandRegion(region)"><component :is="store.focused ? Minimize2 : Maximize2" class="size-4" /></button>
  </div>
</template>
