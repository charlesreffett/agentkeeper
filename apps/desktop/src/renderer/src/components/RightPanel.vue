<script setup lang="ts">
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { openBrowserTab } from '@/composables/useBrowserTabs'
import { usePaneOptions } from '@/composables/usePaneOptions'
import TerminalPanel from '@/components/TerminalPanel.vue'
import PaneTabs from '@/components/PaneTabs.vue'
import { t } from '@/i18n'
import FileTree from '@/components/FileTree.vue'
import DiffPane from '@/components/diff/DiffPane.vue'
import GitChanges from '@/components/GitChanges.vue'
import BrowserPane from '@/components/browser/BrowserPane.vue'
import RailResizer from '@/components/RailResizer.vue'
import FilePane from '@/components/FilePane.vue'
import AgentPane from '@/components/session/AgentPane.vue'
import SubagentsPane from '@/components/session/SubagentsPane.vue'
import PluginView from '@/views/plugins/PluginView.vue'
import { pathWithin } from '@/lib/filePath'
import { agentTabName } from '@/lib/agentName'
import type { RailTabId } from '@/lib/sessionRail'
import { useRightPanelStore } from '@/stores/rightPanel'
import { useSessionStore } from '@/stores/sessions'

const props = defineProps<{ projectPath: string }>()
const store = useRightPanelStore()
const sessions = useSessionStore()
function openTreeFile(path: string) {
  const relative = pathWithin(props.projectPath, path)
  if (relative) store.openFile(relative)
}


const allPanes = computed(() => store.paneIds.map(id => ({ id, name: paneName(id) })))
function paneName(id: RailTabId): string {
  const builtins: Record<string, string> = { files: t('shell.rightPanel.files'), git: t('shell.rightPanel.gitChanges'), diff: t('shell.diff.title'), browser: t('shell.rightPanel.browser'), terminal: t('shell.terminal.title') }
  if (id.startsWith('browser:')) {
    const page = store.browserPages[id.slice(8)]
    return page?.title || (page?.url !== 'about:blank' ? page?.url : null) || t('shell.browser.newTab')
  }
  const tab = store.opened.find(tab => tab.id === id)
  return builtins[id] ?? store.pluginTabs.find(tab => tab.tabId === id)?.label ?? (tab?.kind === 'file' ? tab.path.split('/').pop()! : tab?.kind === 'agent' ? agentTabName(tab, sessions.currentSession?.agents ?? []) : t('sessions.delegation.title'))
}
const options = usePaneOptions()
const root = ref<HTMLElement | null>(null)
const headerBounds = ref({ left: '0px', width: '0px' })
function measureHeader() {
  const bounds = root.value?.getBoundingClientRect()
  if (bounds) headerBounds.value = { left: `${bounds.left}px`, width: `${bounds.width}px` }
}
useResizeObserver(root, measureHeader)
watch(() => [store.width, store.focused, store.open], measureHeader, { flush: 'post' })
onMounted(() => window.addEventListener('resize', measureHeader))
onBeforeUnmount(() => window.removeEventListener('resize', measureHeader))
function openPane(id: RailTabId) {
  if (id === 'browser' && sessions.currentSession) { void openBrowserTab(sessions.currentSession, 'about:blank'); return }
  if (id === 'subagents') store.openSubagents()
  else store.reveal(id)
}
function dismissNarrow(event: KeyboardEvent) {
  if (!event.defaultPrevented && !store.focused && (root.value?.parentElement?.clientWidth ?? 0) < 640) store.open = false
}
function paneStyle(id: RailTabId) {
  return { gridColumn: store.focusPanes.includes(id) ? '1' : store.focused && store.sidePanes.length ? '2' : '1', gridRow: '1' }
}
</script>
<template>
  <aside ref="root" @keydown.esc="dismissNarrow" class="rail relative grid min-h-0 overflow-hidden bg-background" :class="store.focused ? 'focused' : 'border-l'" :style="{ '--rail-width': store.width, gridTemplateColumns: store.focused && store.sidePanes.length ? 'minmax(0, 1fr) minmax(18rem, 35%)' : 'minmax(0, 1fr)' }" :aria-label="t('shell.rightPanel.label')">
    <Teleport to="#pane-header">
    <div v-if="store.open" class="absolute inset-y-0 grid min-w-0 items-center" style="-webkit-app-region: drag" :style="{ ...headerBounds, gridTemplateColumns: store.focused ? (store.sidePanes.length ? 'minmax(0, 1fr) minmax(18rem, 35%)' : 'minmax(0, 1fr) 7rem') : 'minmax(0, 1fr)' }">
      <PaneTabs v-if="store.focused" :ids="store.focusPanes" :active="store.focusSelection" :name="paneName" focus />

      <PaneTabs class="pr-20" :ids="store.sidePanes" :active="store.sideSelection" :name="paneName" />
    </div>
    </Teleport>
    <RailResizer v-if="!store.focused" class="resizer" />
    <div v-if="!store.paneIds.length" class="flex flex-col items-center justify-center gap-2 p-6">
      <p class="mb-2 text-sm text-muted-foreground">{{ t('shell.rightPanel.openPane') }}</p>
      <button v-for="option in options" :key="option.id" class="w-full max-w-64 rounded-md border px-4 py-2 text-left text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" @click="openPane(option.id)">{{ option.name }}</button>
      <button v-for="tab in [...store.pluginTabs, ...store.closedPluginTabs]" :key="tab.tabId" class="w-full max-w-64 rounded-md border px-4 py-2 text-left text-sm hover:bg-accent" @click="store.reopenPluginTab(tab.tabId)">{{ tab.label || tab.id }}</button>
    </div>
    <div v-for="pane in allPanes" v-show="store.paneVisible(pane.id)" :key="`${store.sessionId}:${pane.id}`" :style="paneStyle(pane.id)" class="min-h-0 min-w-0 overflow-hidden border-l" :id="`pane-content-${pane.id}`" role="tabpanel" :aria-labelledby="`pane-tab-${pane.id}`" tabindex="0">
      <div v-if="pane.id === 'files'" class="h-full overflow-auto p-2"><FileTree :root-path="props.projectPath" @open="openTreeFile" /></div>
      <div v-else-if="pane.id === 'git'" class="h-full overflow-auto p-2"><GitChanges :project-path="props.projectPath" :auto-analyze="store.triggerGitAnalyze" @open="store.openFileDiff($event, ['uncommitted'])" /></div>
      <DiffPane v-else-if="pane.id === 'diff'" :worktree="props.projectPath" />
      <BrowserPane v-else-if="pane.id === 'browser' || pane.id.startsWith('browser:')" :page-id="pane.id.startsWith('browser:') ? pane.id.slice(8) : undefined" />
      <TerminalPanel v-else-if="pane.id === 'terminal'" embedded :visible="store.paneVisible('terminal')" />
      <template v-for="tab in store.opened.filter(tab => tab.id === pane.id)" :key="tab.id">
        <FilePane v-if="tab.kind === 'file'" :root="props.projectPath" :file="tab" />
        <AgentPane v-else-if="tab.kind === 'agent'" :tab="tab" />
        <SubagentsPane v-else />
      </template>
      <PluginView v-for="tab in store.pluginTabs.filter(tab => tab.tabId === pane.id)" :key="tab.tabId" :rail="{ pluginId: tab.pluginId, view: tab.view, sessionId: store.sessionId! }" />
    </div>
  </aside>
</template>
<style scoped>
/* 22rem is the least the chat needs to stay usable, 18rem the least the rail does.
   Where both don't fit, the rail lies over the chat instead. */
.rail {
  position: relative;
  flex: none;
  width: clamp(18rem, var(--rail-width) * 100cqw, 100cqw - 22rem);
}
.focused {
  flex: 1;
  min-width: 0;
}
@container rail-space (width < 40rem) {
  .rail:not(.focused) {
    position: absolute;
    inset: 0 0 0 auto;
    width: min(32rem, 100cqw - 3rem);
    box-shadow: 0 0 2rem rgb(0 0 0 / 0.35);
  }
  .resizer {
    display: none;
  }
}
</style>
