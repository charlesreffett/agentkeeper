<script setup lang="ts">
import { computed } from 'vue'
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
  const tab = store.opened.find(tab => tab.id === id)
  return builtins[id] ?? store.pluginTabs.find(tab => tab.tabId === id)?.label ?? (tab?.kind === 'file' ? tab.path.split('/').pop()! : tab?.kind === 'agent' ? agentTabName(tab, sessions.currentSession?.agents ?? []) : t('sessions.delegation.title'))
}
const options = computed(() => ['files', 'git', 'diff', 'browser', 'terminal'].map(id => ({ id: id as RailTabId, name: paneName(id as RailTabId) })))
function paneStyle(id: RailTabId) {
  return { gridColumn: store.focusPanes.includes(id) ? '1' : store.focused && store.sidePanes.length ? '2' : '1', gridRow: '1' }
}
</script>
<template>
  <aside class="rail relative grid min-h-0 overflow-hidden bg-background" :class="store.focused ? 'focused' : 'border-l'" :style="{ '--rail-width': store.width, gridTemplateColumns: store.focused && store.sidePanes.length ? 'minmax(0, 1fr) minmax(18rem, 35%)' : 'minmax(0, 1fr)' }" :aria-label="t('shell.rightPanel.label')">
    <Teleport to="#pane-header">
    <div v-if="store.open" class="flex min-w-0 flex-1 items-center gap-2" style="-webkit-app-region: no-drag">
      <PaneTabs v-if="store.focused" :ids="store.focusPanes" :active="store.focusSelection" :name="paneName" focus />
      <div v-else class="flex-1" />
      <PaneTabs :ids="store.sidePanes" :active="store.sideSelection" :name="paneName" />
    </div>
    </Teleport>
    <Teleport to="[data-rail-space]">
      <div v-if="store.open && !store.focused" class="scrim" aria-hidden="true" @click="store.open = false" />
    </Teleport>
    <RailResizer v-if="!store.focused" class="resizer" />
    <div v-if="!store.paneIds.length" class="flex flex-col items-center justify-center gap-2 p-6">
      <p class="mb-2 text-sm text-muted-foreground">{{ t('shell.rightPanel.openPane') }}</p>
      <button v-for="option in options" :key="option.id" class="w-full max-w-64 rounded-md border px-4 py-2 text-left text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" @click="store.reveal(option.id)">{{ option.name }}</button>
      <button v-for="tab in [...store.pluginTabs, ...store.closedPluginTabs]" :key="tab.tabId" class="w-full max-w-64 rounded-md border px-4 py-2 text-left text-sm hover:bg-accent" @click="store.reopenPluginTab(tab.tabId)">{{ tab.label || tab.id }}</button>
    </div>
    <div v-for="pane in allPanes" v-show="store.paneVisible(pane.id)" :key="`${store.sessionId}:${pane.id}`" :style="paneStyle(pane.id)" class="min-h-0 min-w-0 overflow-hidden border-l" :aria-label="pane.name">
      <div v-if="pane.id === 'files'" class="h-full overflow-auto p-2"><FileTree :root-path="props.projectPath" @open="openTreeFile" /></div>
      <div v-else-if="pane.id === 'git'" class="h-full overflow-auto p-2"><GitChanges :project-path="props.projectPath" :auto-analyze="store.triggerGitAnalyze" @open="store.openFileDiff($event, ['uncommitted'])" /></div>
      <DiffPane v-else-if="pane.id === 'diff'" :worktree="props.projectPath" />
      <BrowserPane v-else-if="pane.id === 'browser'" />
      <TerminalPanel v-else-if="pane.id === 'terminal'" embedded />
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
.scrim {
  display: none;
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
  .scrim {
    display: block;
    position: absolute;
    inset: 0;
    background: rgb(0 0 0 / 0.3);
  }
  .resizer {
    display: none;
  }
}
</style>
