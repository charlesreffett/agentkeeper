<script setup lang="ts">
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { t } from '@/i18n'
import FileTree from '@/components/FileTree.vue'
import DiffPane from '@/components/diff/DiffPane.vue'
import GitChanges from '@/components/GitChanges.vue'
import BrowserPane from '@/components/browser/BrowserPane.vue'
import { useRightPanelStore, type RightPanelTab } from '@/stores/rightPanel'

const props = defineProps<{ projectPath: string }>()
const store = useRightPanelStore()
</script>

<template>
  <div :class="store.activeTab === 'diff' ? 'w-[clamp(22rem,35vw,900px)]' : store.activeTab === 'browser' ? 'w-[clamp(24rem,42vw,1100px)]' : 'w-72'" class="shrink-0 border-l bg-background flex flex-col overflow-hidden">
    <Tabs
      :model-value="store.activeTab"
      class="flex flex-col flex-1 min-h-0"
      @update:model-value="v => store.activeTab = v as RightPanelTab"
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
      <TabsContent value="diff" class="flex-1 min-h-0 overflow-hidden"><DiffPane :worktree="props.projectPath" /></TabsContent>
      <TabsContent value="browser" class="flex-1 min-h-0 overflow-hidden"><BrowserPane /></TabsContent>
    </Tabs>
  </div>
</template>
