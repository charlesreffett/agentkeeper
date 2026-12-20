<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { openBrowserTab } from '@/composables/useBrowserTabs'
import { useSessionStore } from '@/stores/sessions'
import { usePaneOptions } from '@/composables/usePaneOptions'
import { useRightPanelStore } from '@/stores/rightPanel'
import type { RailTabId } from '@/lib/sessionRail'
import { t } from '@/i18n'
import { Plus, X, Maximize2, Minimize2 } from '@/components/icons/app-icons'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
const props = defineProps<{ ids: RailTabId[]; active?: RailTabId; name: (id: RailTabId) => string; focus?: boolean }>()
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
  const next = strip.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? strip.value?.parentElement?.querySelector<HTMLElement>('button')
  next?.focus()
}
async function open(id: RailTabId) {
  if (id === 'browser') {
    const session = useSessionStore().currentSession
    if (!session) return
    const tab = await openBrowserTab(session, 'about:blank')
    store.movePane(`browser:${tab.id}`, !!props.focus)
    return
  }
  if (id === 'subagents') store.openSubagents()
  else if (id.startsWith('plugin:')) store.reopenPluginTab(id as `plugin:${string}:${string}`)
  else store.reveal(id)
  store.movePane(id, !!props.focus)
}
</script>
<template>
  <div class="flex min-w-0 flex-1 items-center gap-1 overflow-hidden" style="-webkit-app-region: drag">
    <div ref="strip" role="tablist" class="flex min-w-0 items-center overflow-x-auto" :aria-label="t(focus ? 'shell.rightPanel.focusGroup' : 'shell.rightPanel.sideGroup')">
      <div style="-webkit-app-region: no-drag" v-for="id in ids" :key="id" @auxclick.middle.prevent="close(id)" class="flex shrink-0 items-center rounded-md" :class="active === id ? 'bg-accent' : 'text-muted-foreground'">
        <button class="max-w-40 truncate rounded-md px-2 py-1 text-xs focus-visible:ring-2 focus-visible:ring-ring" :id="`pane-tab-${id}`" role="tab" :aria-selected="active === id" :aria-controls="`pane-content-${id}`" :tabindex="active === id ? 0 : -1" @keydown="navigate($event, id)" @keydown.delete.prevent="close(id)" @click="select(id)">{{ name(id) }}</button>
        <button class="rounded p-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" :aria-label="t(focus ? 'shell.rightPanel.moveSide' : 'shell.rightPanel.moveFocus')" @click="store.movePane(id, !focus)"><component :is="focus ? Minimize2 : Maximize2" class="size-3" /></button>
        <button class="rounded p-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" :aria-label="t('shell.file.closeTab', { name: name(id) })" @click="close(id)"><X class="size-3" /></button>
      </div>
    </div>
    <DropdownMenu>
      <DropdownMenuTrigger as-child><button style="-webkit-app-region: no-drag" class="shrink-0 rounded p-1.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" :aria-label="t('shell.rightPanel.openPane')" :title="t('shell.rightPanel.openPane')"><Plus class="size-4" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem v-for="option in options" :key="option.id" @select="open(option.id)">{{ option.name }}</DropdownMenuItem>
        <DropdownMenuItem v-for="tab in [...store.pluginTabs, ...store.closedPluginTabs]" :key="tab.tabId" @select="open(tab.tabId)">{{ tab.label || tab.id }}</DropdownMenuItem>
        <DropdownMenuItem v-if="ids.length" @select="store.moveAll(!focus)">{{ t(focus ? 'shell.rightPanel.moveAllSide' : 'shell.rightPanel.moveAllFocus') }}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
</template>
