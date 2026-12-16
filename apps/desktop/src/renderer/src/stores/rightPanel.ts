import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { DiffSource } from '@shared/diffs'
import type { Attachment } from '@shared/ipc-contract'
import { useLayoutStore } from './layout'

export type RightPanelTab = 'files' | 'git' | 'diff' | 'browser'

export const useRightPanelStore = defineStore('rightPanel', () => {
  const activeTab = ref<RightPanelTab>('files')
  const pendingReview = ref<{ session: string; text: string; ids: string[] } | null>(null)
  const diffSource = ref<DiffSource>({ kind: 'uncommitted' })
  /** Files another panel wants in a session's composer. */
  const pendingAttachments = ref<{ session: string; attachments: Attachment[] } | null>(null)
  /** Chosen browser tab per session; null is the empty "new tab" page. */
  const browserTabs = ref<Record<string, string | null>>({})

  /** A native page view occupies the panel; anything HTML draws there is unseen. */
  const browserPageOpen = ref(false)

  function reveal(tab: RightPanelTab) {
    activeTab.value = tab
    const layout = useLayoutStore()
    if (!layout.rightPanelOpen) layout.toggleRightPanel()
  }
  /** Set until the diff pane has scrolled to it. */
  const revealFile = ref<string | null>(null)
  function openDiff(source: DiffSource) {
    revealFile.value = null
    diffSource.value = source
    reveal('diff')
  }
  function openFileDiff(file: string) {
    openDiff({ kind: 'branch' })
    revealFile.value = file
  }
  const triggerGitAnalyze = ref(0)

  function openGitChanges() {
    activeTab.value = 'git'
    triggerGitAnalyze.value++
  }

  return { pendingAttachments, browserTabs, browserPageOpen, reveal, pendingReview, diffSource, revealFile, openDiff, openFileDiff, activeTab, triggerGitAnalyze, openGitChanges }
})
