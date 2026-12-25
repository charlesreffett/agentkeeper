<script setup lang="ts">
import { useElementSize } from '@vueuse/core'
import { computed, nextTick, ref, watch, onBeforeUnmount } from 'vue'
import { useAppHeaderPosition } from '@/composables/useAppHeaderPosition'
import { openBrowserTab } from '@/composables/useBrowserTabs'
import { usePaneOptions } from '@/composables/usePaneOptions'
import TerminalPanel from '@/components/TerminalPanel.vue'
import PaneTabs from '@/components/PaneTabs.vue'
import { t } from '@/i18n'
import FileTree from '@/components/FileTree.vue'
import DiffPane from '@/components/diff/DiffPane.vue'
import PullRequestPanel from '@/components/PullRequestPanel.vue'
import GitChanges from '@/components/GitChanges.vue'
import BrowserPane from '@/components/browser/BrowserPane.vue'
import PaneResizer from '@/components/PaneResizer.vue'
import FilePane from '@/components/FilePane.vue'
import AgentPane from '@/components/session/AgentPane.vue'
import SubagentsPane from '@/components/session/SubagentsPane.vue'
import PluginView from '@/views/plugins/PluginView.vue'
import { pathWithin } from '@/lib/filePath'
import { agentTabName } from '@/lib/agentName'
import { PANE_REGIONS, SESSION_MIN_SIZE, SIDEBAR_MIN_WIDTH, fitSidebarWidth, fitPaneSizes, paneRegionRect, paneDropPreview, type PaneDropPreview, type PaneRect, type PaneRegion, type RailTabId } from '@/lib/sessionRail'
import { useRightPanelStore } from '@/stores/rightPanel'
import { useSessionStore } from '@/stores/sessions'

const props = defineProps<{ projectPath: string }>()
const store = useRightPanelStore()
const sessions = useSessionStore()
function openTreeFile(path: string) {
  const relative = pathWithin(props.projectPath, path)
  if (relative) store.openFile(relative)
}


const allPanes = computed(() => store.paneIds.map(id => ({ id })))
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
const { style: headerStyle, rightInset: headerInset } = useAppHeaderPosition(root)
function openPane(id: RailTabId) {
  if (id === 'browser' && sessions.currentSession) { void openBrowserTab(sessions.currentSession, 'about:blank'); return }
  if (id === 'subagents') store.openSubagents()
  else store.reveal(id)
}
const regions = computed(() => store.open ? PANE_REGIONS.filter(region => store.regionPanes(region).length && (!store.focused || store.expandedRegion === region)) : [])
const { width: workspaceWidth, height: workspaceHeight } = useElementSize(root)
const sizes = computed(() => fitPaneSizes(workspaceWidth.value, workspaceHeight.value, {
  top: regions.value.includes('focus-top') && !store.focused ? store.regionSizes.top : 0,
  bottom: regions.value.includes('focus-bottom') && !store.focused ? store.regionSizes.bottom : 0,
  side: store.sideVisible ? store.width : 0,
}, store.sideVisible))
const sideWidth = computed(() => sizes.value.side)
const mainWidth = computed(() => 1 - sideWidth.value)
const topHeight = computed(() => sizes.value.top)
const bottomHeight = computed(() => sizes.value.bottom)
const heightRoom = computed(() => Math.max(0, 1 - SESSION_MIN_SIZE.height / Math.max(1, workspaceHeight.value)))
const sideMax = computed(() => Math.max(0, 1 - SESSION_MIN_SIZE.width / Math.max(1, workspaceWidth.value)))
const paneMinHeight = computed(() => 36 / Math.max(1, workspaceHeight.value))
function resizeMain(key: 'top' | 'bottom', value: number) {
  // Normalize saved preferences to the rendered sizes after a window resize.
  store.setRegionSizes({
    ...(regions.value.includes('focus-top') ? { top: topHeight.value } : {}),
    ...(regions.value.includes('focus-bottom') ? { bottom: bottomHeight.value } : {}),
    [key]: value,
  })
}
const chatStyle = computed(() => store.focused ? {} : { position: 'absolute' as const, left: 0, width: `${mainWidth.value * 100}%`, top: `${topHeight.value * 100}%`, height: `${(1 - topHeight.value - bottomHeight.value) * 100}%` })
const headerColumns = computed(() => sideWidth.value ? `minmax(0, ${mainWidth.value}fr) minmax(0, ${sideWidth.value}fr)` : 'minmax(0, 1fr)') // i18n-ignore: CSS grid template
function regionStyle(region: PaneRegion) {
  if (store.focused) return { position: 'absolute' as const, inset: '0' }
  const bothSide = regions.value.includes('side-top') && regions.value.includes('side-bottom')
  const box = paneRegionRect(region, topHeight.value, bottomHeight.value, sideWidth.value, bothSide ? store.regionSizes.side : undefined)
  return { position: 'absolute' as const, left: `${box.left * 100}%`, top: `${box.top * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }
}
function inAppHeader(region: PaneRegion) {
  return store.focused || region === 'focus-top' || region === 'side-top' || (region === 'side-bottom' && !regions.value.includes('side-top'))
}
function paneStyle(id: RailTabId) { return regionStyle(store.paneRegion(id)) }
const dropBounds = ref({ left: 0, top: 0, width: 0, height: 0 })
const preview = ref<PaneDropPreview | null>(null)
watch(() => store.draggingPane, id => {
  preview.value = null
  if (!id) return
  const bounds = root.value?.getBoundingClientRect()
  const header = document.getElementById('workspace-header')?.getBoundingClientRect()
  if (bounds) {
    const top = header?.top ?? bounds.top
    dropBounds.value = { left: bounds.left, top, width: bounds.width, height: bounds.bottom - top }
  }
})
const dropStyle = computed(() => Object.fromEntries(Object.entries(dropBounds.value).map(([key, value]) => [key, `${value}px`])))
const previewStyle = computed(() => preview.value ? {
  left: `${preview.value.left * 100}%`, top: `${preview.value.top * 100}%`,
  width: `${preview.value.width * 100}%`, height: `${preview.value.height * 100}%`,
} : {})
function hoverDrop(event: DragEvent) {
  const bounds = dropBounds.value
  const occupied: Partial<Record<PaneRegion, PaneRect>> = {}
  for (const region of regions.value) {
    const id = store.regionSelection(region)
    const element = id ? document.getElementById(`pane-content-${id}`) : null
    const rect = element?.getBoundingClientRect()
    if (!rect || !rect.width || !rect.height) continue
    const top = inAppHeader(region) ? bounds.top : rect.top
    occupied[region] = { left: (rect.left - bounds.left) / bounds.width, top: (top - bounds.top) / bounds.height, width: rect.width / bounds.width, height: (rect.bottom - top) / bounds.height }
  }
  preview.value = paneDropPreview(store.dropTargets, (event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height, sideWidth.value || fitSidebarWidth(workspaceWidth.value, store.width), occupied, sideWidth.value)
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
}
async function drop(event: DragEvent) {
  hoverDrop(event)
  const id = store.draggingPane
  if (id && preview.value && event.dataTransfer?.getData('application/x-agentkeeper-pane') === id) {
    store.moveToRegion(id, preview.value.region)
    await nextTick()
    document.getElementById(`pane-tab-${id}`)?.focus()
  }
  store.draggingPane = null
  preview.value = null
}
watch(() => store.sessionId, () => { store.draggingPane = null })
onBeforeUnmount(() => { store.draggingPane = null })
</script>
<template>
  <section ref="root" class="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-background" :aria-label="t('shell.rightPanel.label')">
    <div data-session-container :style="chatStyle" :class="store.focused ? 'contents' : 'flex flex-col overflow-hidden'"><slot /></div>
    <Teleport to="body">
      <div v-if="store.draggingPane" data-pane-drop-overlay class="fixed z-[100]" style="-webkit-app-region: no-drag" :style="dropStyle" @dragover.prevent="hoverDrop" @dragleave.self="preview = null" @drop.prevent="drop">
        <div v-if="preview" class="pointer-events-none absolute rounded-lg border-2 border-primary bg-primary/10 shadow-[inset_0_0_0_8px_hsl(var(--primary)/0.04)]" :style="previewStyle" :data-pane-drop-target="preview.id">
          <span class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-primary px-3 py-1 text-sm font-medium text-primary-foreground">{{ t('shell.rightPanel.moveHere') }}</span>
        </div>
      </div>
    </Teleport>
    <Teleport defer to="#workspace-header">
      <div v-if="store.open" class="absolute inset-y-0 grid min-w-0" :style="{ ...headerStyle, gridTemplateColumns: headerColumns }">
        <div v-for="region in regions.filter(inAppHeader)" :key="region" class="pointer-events-auto flex min-w-0 items-center border-l px-2" :style="{ gridColumn: !store.focused && region.startsWith('side') ? '2' : '1', paddingRight: store.focused || region.startsWith('side') || !sideWidth ? `calc(0.5rem + ${headerInset}px)` : undefined }">
          <PaneTabs window-drag :ids="store.regionPanes(region)" :active="store.regionSelection(region)" :name="paneName" :focus="region.startsWith('focus')" :region="region" />
        </div>
      </div>
    </Teleport>
    <div v-for="region in regions.filter(region => !inAppHeader(region))" :key="region" :style="regionStyle(region)" class="pointer-events-none z-10 flex min-h-0 min-w-0 flex-col">
      <div class="pointer-events-auto flex h-9 shrink-0 border-b bg-background px-2">
        <PaneTabs :ids="store.regionPanes(region)" :active="store.regionSelection(region)" :name="paneName" :focus="region.startsWith('focus')" :region="region" />
      </div>
    </div>
    <PaneResizer data-pane-resizer="side-width" v-if="sideWidth" vertical reverse :value="sideWidth" :min="Math.min(SIDEBAR_MIN_WIDTH / Math.max(1, workspaceWidth), sideMax)" :max="sideMax" :style="{ left: `${mainWidth * 100}%`, top: 0, bottom: 0 }" @change="store.setWidth" />
    <PaneResizer data-pane-resizer="main-top" v-if="topHeight" :value="topHeight" :min="Math.min(paneMinHeight, Math.max(0, heightRoom - bottomHeight))" :max="Math.max(0, heightRoom - bottomHeight)" :style="{ left: 0, width: `${mainWidth * 100}%`, top: `${topHeight * 100}%` }" @change="resizeMain('top', $event)" />
    <PaneResizer data-pane-resizer="main-bottom" v-if="bottomHeight" reverse :value="bottomHeight" :min="Math.min(paneMinHeight, Math.max(0, heightRoom - topHeight))" :max="Math.max(0, heightRoom - topHeight)" :style="{ left: 0, width: `${mainWidth * 100}%`, top: `${(1 - bottomHeight) * 100}%` }" @change="resizeMain('bottom', $event)" />
    <PaneResizer data-pane-resizer="side-split" v-if="!store.focused && regions.includes('side-top') && regions.includes('side-bottom')" :value="store.regionSizes.side" :min="Math.min(0.5, paneMinHeight)" :max="Math.max(0.5, 1 - paneMinHeight)" :style="{ left: `${mainWidth * 100}%`, width: `${sideWidth * 100}%`, top: `${store.regionSizes.side * 100}%` }" @change="store.setRegionSize('side', $event)" />
    <div v-if="store.sideVisible && !store.sidePanes.length" :style="regionStyle('side-top')" class="flex flex-col items-center justify-center gap-2 overflow-auto border-l bg-background p-6">
      <p class="mb-2 text-sm text-muted-foreground">{{ t('shell.rightPanel.openPane') }}</p>
      <button data-open-pane v-for="option in options" :key="option.id" class="w-full max-w-64 rounded-md border px-4 py-2 text-left text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" @click="openPane(option.id)">{{ option.name }}</button>
      <button v-for="tab in [...store.pluginTabs, ...store.closedPluginTabs]" :key="tab.tabId" class="w-full max-w-64 rounded-md border px-4 py-2 text-left text-sm hover:bg-accent" @click="store.reopenPluginTab(tab.tabId)">{{ tab.label || tab.id }}</button>
    </div>
    <div v-for="pane in allPanes" v-show="store.paneVisible(pane.id)" :key="`${store.sessionId}:${pane.id}`" :style="paneStyle(pane.id)" class="min-h-0 min-w-0 overflow-hidden border-l" :class="!inAppHeader(store.paneRegion(pane.id)) && 'pt-9'" :id="`pane-content-${pane.id}`" role="tabpanel" :aria-labelledby="`pane-tab-${pane.id}`" tabindex="0">
      <div v-if="pane.id === 'files'" class="h-full overflow-auto p-2"><FileTree :root-path="props.projectPath" @open="openTreeFile" /></div>
      <div v-else-if="pane.id === 'git'" class="h-full overflow-auto p-2">
        <PullRequestPanel v-if="sessions.currentSession" :key="sessions.currentSession.localId" :session="sessions.currentSession" :workspace="props.projectPath" />
        <GitChanges :project-path="props.projectPath" :auto-analyze="store.triggerGitAnalyze" @open="store.openFileDiff($event, ['uncommitted'])" />
      </div>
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
  </section>
</template>
