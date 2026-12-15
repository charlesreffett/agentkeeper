import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { DiffSource } from '@shared/diffs'
import { useLayoutStore } from './layout'

export const useRightPanelStore = defineStore('rightPanel', () => {
  const activeTab = ref<'files' | 'git' | 'diff'>('files')
  const pendingReview = ref<{ session: string; text: string; ids: string[] } | null>(null)
  const diffSource = ref<DiffSource>({ kind: 'uncommitted' })
  function openDiff(source: DiffSource) {
    diffSource.value = source
    activeTab.value = 'diff'
    const layout = useLayoutStore()
    if (!layout.rightPanelOpen) layout.toggleRightPanel()
  }
  const triggerGitAnalyze = ref(0)

  function openGitChanges() {
    activeTab.value = 'git'
    triggerGitAnalyze.value++
  }

  return { pendingReview, diffSource, openDiff, activeTab, triggerGitAnalyze, openGitChanges }
})
