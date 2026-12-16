<script setup lang="ts">
import { ref } from 'vue'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { t } from '@/i18n'
import FileTree from '@/components/FileTree.vue'
import DiffPane from '@/components/diff/DiffPane.vue'
import GitChanges from '@/components/GitChanges.vue'
import BrowserPane from '@/components/browser/BrowserPane.vue'
import RailResizer from '@/components/RailResizer.vue'
import type { RailTab } from '@/lib/sessionRail'
import { useRightPanelStore } from '@/stores/rightPanel'

const props = defineProps<{ projectPath: string }>()
const store = useRightPanelStore()

const scrim = ref<HTMLElement | null>(null)
function onEscape(event: KeyboardEvent) {
  // Only the narrow layout, where the rail covers the chat, has something to dismiss.
  if (event.defaultPrevented || !scrim.value?.checkVisibility()) return
  store.open = false
}
</script>

<template>
  <div ref="scrim" class="scrim" aria-hidden="true" @click="store.open = false" />
  <aside
    class="rail flex flex-col overflow-hidden border-l bg-background"
    :style="{ '--rail-width': store.width }"
    :aria-label="t('shell.rightPanel.label')"
    @keydown.esc="onEscape"
  >
    <RailResizer class="resizer" />
    <Tabs
      :model-value="store.activeTab"
      class="flex flex-col flex-1 min-h-0"
      @update:model-value="v => store.activeTab = v as RailTab"
    >
      <TabsList class="mx-2 mt-2 w-auto">
        <TabsTrigger value="files">{{ t('shell.rightPanel.files') }}</TabsTrigger>
        <TabsTrigger value="git">{{ t('shell.rightPanel.gitChanges') }}</TabsTrigger>
        <TabsTrigger value="diff">{{ t('shell.diff.title') }}</TabsTrigger>
        <TabsTrigger value="browser">{{ t('shell.rightPanel.browser') }}</TabsTrigger>
      </TabsList>
      <TabsContent value="files" class="flex-1 overflow-auto p-2">
        <FileTree :root-path="props.projectPath" />
      </TabsContent>
      <TabsContent value="git" class="flex-1 overflow-auto p-2">
        <GitChanges :project-path="props.projectPath" :auto-analyze="store.triggerGitAnalyze" />
      </TabsContent>
      <TabsContent value="diff" class="flex-1 min-h-0 overflow-hidden"><DiffPane :key="store.sessionId ?? ''" :worktree="props.projectPath" /></TabsContent>
      <TabsContent value="browser" class="flex-1 min-h-0 overflow-hidden"><BrowserPane /></TabsContent>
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
@container rail-space (width < 40rem) {
  .rail {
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
