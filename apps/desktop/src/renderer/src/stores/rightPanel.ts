import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, watch } from 'vue'
import type { DiffSource } from '@shared/diffs'
import type { Attachment } from '@shared/ipc-contract'
import { clampRailWidth, closeOpenTab, defaultRail, openAgentTab, openFileTab, parseRails, serializeRails, type AgentTarget, type RailTabId, type SessionRail } from '@/lib/sessionRail'
import { parsePlacement, type ChatPlacement } from '@/lib/floatingChat'
import { useSessionStore } from './sessions'

const RAILS_KEY = 'agentkeeper.ui.rails'
const WIDTH_KEY = 'agentkeeper.ui.railWidth'
const CHAT_KEY = 'agentkeeper.ui.floatingChat'

function read(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
function write(key: string, value: string): void {
  try { localStorage.setItem(key, value) } catch { /* The panel still works, it just won't be remembered. */ }
}

type FileDiffSource = 'branch' | 'uncommitted'

/** The right panel. Each session has its own; the unqualified state below is the current session's. */
export const useRightPanelStore = defineStore('rightPanel', () => {
  const sessions = useSessionStore()
  const sessionId = computed(() => sessions.currentSession?.localId ?? null)

  const rails = ref(parseRails(read(RAILS_KEY)))
  const rail = computed<SessionRail>(() => (sessionId.value ? rails.value.get(sessionId.value) : undefined) ?? defaultRail())

  function update(id: string | null, change: Partial<SessionRail>) {
    if (!id) return
    const next = { ...(rails.value.get(id) ?? defaultRail()), ...change }
    // Re-inserted, so the map stays ordered by last use.
    rails.value.delete(id)
    rails.value.set(id, next)
    write(RAILS_KEY, serializeRails(rails.value))
  }
  onScopeDispose(window.agentkeeper.sessions.onDeleted((id) => {
    delete browserTabs.value[id]
    if (rails.value.delete(id)) write(RAILS_KEY, serializeRails(rails.value))
  }))

  const open = computed({ get: () => rail.value.open, set: (value) => update(sessionId.value, { open: value }) })
  const activeTab = computed({ get: () => rail.value.tab, set: (value) => update(sessionId.value, { tab: value }) })
  const opened = computed(() => rail.value.opened)
  const diffSource = computed({ get: () => rail.value.diffSource, set: (value) => update(sessionId.value, { diffSource: value }) })

  /** Share of the space beside the sessions list. One preference for every session. */
  const width = ref(clampRailWidth(Number(read(WIDTH_KEY) ?? NaN)))
  function setWidth(value: number) {
    width.value = clampRailWidth(value)
    write(WIDTH_KEY, String(width.value))
  }

  /** The panel is the main view and the chat floats over it. */
  const focused = computed(() => rail.value.open && rail.value.layout === 'focus')
  function toggleFocus() {
    update(sessionId.value, { open: true, layout: focused.value ? 'split' : 'focus' })
  }
  const chatCollapsed = computed({ get: () => rail.value.chatCollapsed, set: (value) => update(sessionId.value, { chatCollapsed: value }) })
  /** Where the floating chat sits. One preference for every session. */
  const chatPlacement = ref(parsePlacement(read(CHAT_KEY)))
  function placeChat(change: Partial<ChatPlacement>) {
    chatPlacement.value = { ...chatPlacement.value, ...change }
    write(CHAT_KEY, JSON.stringify(chatPlacement.value))
  }

  const pendingReview = ref<{ session: string; text: string; ids: string[] } | null>(null)
  /** Files another panel wants in a session's composer. */
  const pendingAttachments = ref<{ session: string; attachments: Attachment[] } | null>(null)
  /** Chosen browser tab per session; null is the empty "new tab" page. */
  const browserTabs = ref<Record<string, string | null>>({})
  /** The page shown in the panel, or null when none is on screen. */
  const shownBrowserTab = ref<string | null>(null)

  function reveal(tab: RailTabId, id = sessionId.value) {
    update(id, { open: true, tab })
  }
  /** Set until the diff pane has scrolled to it. */
  const revealFile = ref<{ file: string; sources: FileDiffSource[] } | null>(null)
  // The file belongs to the session it was clicked in.
  watch(sessionId, () => { revealFile.value = null }, { flush: 'sync' })
  function openDiff(source: DiffSource) {
    revealFile.value = null
    update(sessionId.value, { open: true, tab: 'diff', diffSource: source })
  }
  /** Shows the file in the first of `sources` that has it. */
  function openFileDiff(file: string, sources: FileDiffSource[] = ['branch', 'uncommitted']) {
    openDiff({ kind: sources[0]! })
    revealFile.value = { file, sources }
  }
  function openFile(path: string, line?: number) {
    update(sessionId.value, openFileTab(rail.value, path, line))
  }
  function openAgent(target: AgentTarget) {
    update(sessionId.value, openAgentTab(rail.value, target))
  }
  function closeTab(id: RailTabId) {
    update(sessionId.value, closeOpenTab(rail.value, id))
  }
  const triggerGitAnalyze = ref(0)

  function openGitChanges() {
    reveal('git')
    triggerGitAnalyze.value++
  }

  return { sessionId, open, activeTab, opened, diffSource, width, setWidth, focused, toggleFocus, chatCollapsed, chatPlacement, placeChat, pendingAttachments, browserTabs, shownBrowserTab, reveal, pendingReview, revealFile, openDiff, openFileDiff, openFile, openAgent, closeTab, triggerGitAnalyze, openGitChanges }
})
