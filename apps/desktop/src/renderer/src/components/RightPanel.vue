<script setup lang="ts">
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { t } from '@/i18n'
import FileTree from '@/components/FileTree.vue'
import DiffPane from '@/components/diff/DiffPane.vue'
import GitChanges from '@/components/GitChanges.vue'
import { useRightPanelStore } from '@/stores/rightPanel'

const props = defineProps<{ projectPath: string }>()
const store = useRightPanelStore()
</script>

<template>
  <div :class="store.activeTab === 'diff' ? 'w-[clamp(22rem,35vw,900px)]' : 'w-72'" class="shrink-0 border-l bg-background flex flex-col overflow-hidden">
    <Tabs
      :model-value="store.activeTab"
      class="flex flex-col flex-1 min-h-0"
      @update:model-value="v => store.activeTab = v as 'files' | 'git' | 'diff'"
    >
      <TabsList class="mx-2 mt-2 w-auto">
        <TabsTrigger value="files">{{ t('shell.rightPanel.files') }}</TabsTrigger>
        <TabsTrigger value="git">{{ t('shell.rightPanel.gitChanges') }}</TabsTrigger>
        <TabsTrigger value="diff">{{ t('shell.diff.title') }}</TabsTrigger>
      </TabsList>
      <TabsContent value="files" class="flex-1 overflow-auto p-2">
        <FileTree :root-path="props.projectPath" />
      </TabsContent>
      <TabsContent value="git" class="flex-1 overflow-auto p-2">
        <GitChanges :project-path="props.projectPath" :auto-analyze="store.triggerGitAnalyze" />
      </TabsContent>
      <TabsContent value="diff" class="flex-1 min-h-0 overflow-hidden"><DiffPane :worktree="props.projectPath" /></TabsContent>
    </Tabs>
  </div>
</template>
