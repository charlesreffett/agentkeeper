<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Bot, Maximize2, Minimize2, Plus, X } from '@/components/icons/app-icons'
import { RAIL_SHORTCUTS } from '@shared/rail-shortcuts'
import { HintTooltip } from '@/components/ui/tooltip'
import { pathWithin } from '@/lib/filePath'
import { isMacPlatform, shortcutKeys } from '@/lib/shortcutKeys'
import { agentTabName } from '@/lib/agentName'
import type { OpenTab, RailTabId } from '@/lib/sessionRail'
import { useRightPanelStore } from '@/stores/rightPanel'
import { useSessionStore } from '@/stores/sessions'

const props = defineProps<{ projectPath: string }>()
const store = useRightPanelStore()
const sessions = useSessionStore()
const activePlugin = computed(() => store.pluginTabs.find(tab => tab.tabId === store.activeTab))

// Switching tabs must not lose an expanded folder or a scroll position, but a tab
// nobody has looked at should not load anything either.
const visited = ref(new Set<RailTabId>())
watch(() => [store.sessionId, store.activeTab] as const, ([session, tab], previous) => {
  if (session !== previous?.[0]) visited.value = new Set()
  visited.value.add(tab)
}, { immediate: true, flush: 'sync' })
const visitedTabs = computed(() => store.opened.filter((tab) => visited.value.has(tab.id)))

function openTreeFile(path: string) {
  const relative = pathWithin(props.projectPath, path)
  if (relative) store.openFile(relative)
}

const strip = ref<HTMLElement | null>(null)
const activeTrigger = () => strip.value?.querySelector<HTMLElement>('[role=tab][data-state=active]')
const showActiveTab = () => activeTrigger()?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
watch(() => store.activeTab, showActiveTab, { flush: 'post' })
onMounted(showActiveTab)
async function closeTab(id: RailTabId) {
  store.closeTab(id)
  visited.value.delete(id)
  await nextTick()
  // The button that had focus is gone.
  if (document.activeElement === document.body) activeTrigger()?.focus()
}
const tabName = (tab: OpenTab) => (tab.kind === 'file' ? tab.path.slice(tab.path.lastIndexOf('/') + 1) : tab.kind === 'agent' ? agentTabName(tab, sessions.currentSession?.agents ?? []) : t('sessions.delegation.title'))
const closableTabs = computed(() => [
  ...store.opened.map(tab => ({ id: tab.id, name: tabName(tab), title: tab.kind === 'file' ? tab.path : tabName(tab), agent: tab.kind !== 'file' })),
  ...store.pluginTabs.map(tab => ({ id: tab.tabId, name: tab.label || tab.id, title: tab.label || tab.id, agent: false })),
])
const hint = (label: string, shortcut: string) => `${label} (${shortcutKeys(shortcut, isMacPlatform).join(isMacPlatform ? '' : '+')})`

const scrim = ref<HTMLElement | null>(null)
function onEscape(event: KeyboardEvent) {
  // Only the narrow layout, where the rail covers the chat, has something to dismiss.
  if (event.defaultPrevented || !scrim.value?.checkVisibility()) return
  store.open = false
}
</script>

<template>
  <div v-if="!store.focused" ref="scrim" class="scrim" aria-hidden="true" @click="store.open = false" />
  <aside
    class="rail flex flex-col overflow-hidden bg-background"
    :class="store.focused ? 'focused' : 'border-l'"
    :style="{ '--rail-width': store.width }"
    :aria-label="t('shell.rightPanel.label')"
    @keydown.esc="onEscape"
  >
    <RailResizer v-if="!store.focused" class="resizer" />
    <Tabs
      :model-value="store.activeTab"
      class="flex flex-col flex-1 min-h-0"
      @update:model-value="v => store.activeTab = v as RailTabId"
    >
      <div class="mx-2 mt-2 flex shrink-0 items-center gap-1">
        <div ref="strip" class="min-w-0 flex-1 overflow-x-auto rounded-lg bg-muted">
          <TabsList class="min-w-full w-max">
            <TabsTrigger value="files" :title="hint(t('shell.rightPanel.files'), RAIL_SHORTCUTS.files)">{{ t('shell.rightPanel.files') }}</TabsTrigger>
            <TabsTrigger value="git">{{ t('shell.rightPanel.gitChanges') }}</TabsTrigger>
            <TabsTrigger value="diff" :title="hint(t('shell.diff.title'), RAIL_SHORTCUTS.diff)">{{ t('shell.diff.title') }}</TabsTrigger>
            <TabsTrigger value="browser">{{ t('shell.rightPanel.browser') }}</TabsTrigger>
            <div v-for="tab in closableTabs" :key="tab.id" role="presentation" class="relative flex" @auxclick.middle.prevent="closeTab(tab.id)">
              <TabsTrigger :value="tab.id" :title="tab.title" class="pr-7" @keydown.delete.prevent="closeTab(tab.id)"><Bot v-if="tab.agent" class="mr-1 size-3.5 shrink-0" /><span class="max-w-40 truncate">{{ tab.name }}</span></TabsTrigger>
              <button
                type="button"
                class="absolute right-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                :title="hint(t('shell.file.closeTab', { name: tab.name }), RAIL_SHORTCUTS.close)"
                :aria-label="t('shell.file.closeTab', { name: tab.title })"
                @click="closeTab(tab.id)"
              >
                <X class="size-3" />
              </button>
            </div>
          </TabsList>
        </div>
        <DropdownMenu v-if="store.closedPluginTabs.length">
          <DropdownMenuTrigger as-child>
            <button
              type="button"
              class="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              :aria-label="t('shell.rightPanel.reopenPluginTabs')"
              :title="t('shell.rightPanel.reopenPluginTabs')"
            >
              <Plus class="size-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="bottom" align="end">
            <DropdownMenuItem v-for="tab in store.closedPluginTabs" :key="tab.tabId" @select="store.reopenPluginTab(tab.tabId)">
              {{ tab.label || tab.id }}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <HintTooltip :label="t('shell.rightPanel.focus')" :shortcut="RAIL_SHORTCUTS.focus" side="bottom" align="end">
          <button
            type="button"
            class="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :class="store.focused && 'bg-accent text-accent-foreground'"
            :aria-label="t('shell.rightPanel.focus')"
            :aria-pressed="store.focused"
            @click="store.toggleFocus()"
          >
            <component :is="store.focused ? Minimize2 : Maximize2" class="size-3.5" />
          </button>
        </HintTooltip>
      </div>
      <TabsContent value="files" :force-mount="visited.has('files')" class="flex-1 overflow-auto p-2">
        <FileTree :key="store.sessionId ?? ''" :root-path="props.projectPath" @open="openTreeFile" />
      </TabsContent>
      <TabsContent value="git" class="flex-1 overflow-auto p-2">
        <GitChanges :project-path="props.projectPath" :auto-analyze="store.triggerGitAnalyze" @open="store.openFileDiff($event, ['uncommitted'])" />
      </TabsContent>
      <TabsContent value="diff" :force-mount="visited.has('diff')" class="flex-1 min-h-0 overflow-hidden"><DiffPane :key="store.sessionId ?? ''" :worktree="props.projectPath" /></TabsContent>
      <TabsContent value="browser" class="flex-1 min-h-0 overflow-hidden"><BrowserPane /></TabsContent>
      <TabsContent v-for="tab in visitedTabs" :key="`${store.sessionId} ${tab.id}`" :value="tab.id" force-mount class="flex-1 min-h-0 overflow-hidden">
        <FilePane v-if="tab.kind === 'file'" :root="props.projectPath" :file="tab" />
        <AgentPane v-else-if="tab.kind === 'agent'" :tab="tab" />
        <SubagentsPane v-else />
      </TabsContent>
      <TabsContent v-if="activePlugin && store.sessionId" :value="activePlugin.tabId" class="flex-1 min-h-0 overflow-hidden">
        <PluginView
          :key="JSON.stringify([store.sessionId, activePlugin.tabId, activePlugin.view])"
          :rail="{ pluginId: activePlugin.pluginId, view: activePlugin.view, sessionId: store.sessionId }"
        />
      </TabsContent>
    </Tabs>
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
