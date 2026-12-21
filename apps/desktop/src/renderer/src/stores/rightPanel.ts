import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, watch } from 'vue'
import type { BrowserTab } from '@shared/browser'
import type { DiffSource } from '@shared/diffs'
import type { Attachment } from '@shared/ipc-contract'
import { clampRailWidth, closeOpenTab, defaultRail, isPluginTabId, openAgentTab, openFileTab, openSubagentsTab, parseRails, serializeRails, type AgentTarget, type PluginTabId, type RailTabId, type SessionRail } from '@/lib/sessionRail'
import { parsePlacement, type ChatPlacement } from '@/lib/floatingChat'
import { useSessionStore } from './sessions'
import { useUIContributionsStore } from './uiContributions'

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
  const contributions = useUIContributionsStore()
  const sessionId = computed(() => sessions.currentSession?.localId ?? null)

  const savedRails = parseRails(read(RAILS_KEY))
  // A saved rail from before auto-open came from a manual interaction.
  for (const saved of savedRails.values()) saved.autoDiff ??= 'manual'
  const rails = ref(savedRails)
  const rail = computed<SessionRail>(() => (sessionId.value ? rails.value.get(sessionId.value) : undefined) ?? defaultRail())

  function update(id: string | null, change: Partial<SessionRail>) {
    if (!id) return
    const next = { ...(rails.value.get(id) ?? defaultRail()), ...change }
    if (change.opened && change.panes === undefined) next.panes = [...new Set([...(next.panes ?? []), ...change.opened.map(tab => tab.id)])]
    if (change.tab && change.panes === undefined) {
      next.panes = [...new Set([...(next.panes ?? []), change.tab])]
      if (next.layout === 'focus' && !next.focusPanes?.length) next.focusPanes = [change.tab]
      if (next.focusPanes?.includes(change.tab)) next.focusSelection = change.tab
      else next.sideSelection = change.tab
    }
    // Re-inserted, so the map stays ordered by last use.
    rails.value.delete(id)
    rails.value.set(id, next)
    write(RAILS_KEY, serializeRails(rails.value))
  }
  onScopeDispose(window.agentkeeper.sessions.onDeleted((id) => {
    delete browserTabs.value[id]
    if (rails.value.delete(id)) write(RAILS_KEY, serializeRails(rails.value))
  }))

  function manual(change: Partial<SessionRail>, id = sessionId.value) {
    update(id, { ...change, autoDiff: 'manual' })
  }

  function canAutoOpen(state: SessionRail) {
    return state.layout === 'split' && !state.open
  }

  const autoDiffCandidate = ref<{ id: string }>()
  watch(() => sessions.latestSuccessfulEdit, (edit) => {
    if (!edit) return
    const { id, live } = edit
    const state = rails.value.get(id) ?? defaultRail()
    if (state.autoDiff) return
    update(id, { autoDiff: 'used' })
    if (live && id === sessionId.value && canAutoOpen(state)) autoDiffCandidate.value = { id }
  }, { flush: 'sync' })

  function showAutomaticDiff(id: string) {
    if (id !== sessionId.value || rail.value.autoDiff !== 'used' || !canAutoOpen(rail.value)) return
    update(id, { open: true, tab: 'diff', diffSource: { kind: 'uncommitted' } })
  }

  const open = computed({ get: () => rail.value.open, set: (value) => manual({ open: value }) })
  const closedPluginTabs = computed(() => contributions.sessionTabs.filter(entry => rail.value.closedPluginTabs?.includes(entry.tabId)))
  const pluginTabs = computed(() => contributions.sessionTabs.filter(entry => !rail.value.closedPluginTabs?.includes(entry.tabId)))

  const activeTab = computed({
    get: () => {
      const tab = rail.value.tab
      return isPluginTabId(tab) && !pluginTabs.value.some(entry => entry.tabId === tab) ? 'files' : tab
    },
    set: (value: RailTabId) => manual({ tab: value }),
  })
  const paneIds = computed(() => (rail.value.panes ?? []).filter(id => !isPluginTabId(id) || pluginTabs.value.some(tab => tab.tabId === id)))
  const focusPanes = computed(() => paneIds.value.filter(id => rail.value.focusPanes?.includes(id)))
  const sidePanes = computed(() => paneIds.value.filter(id => !focusPanes.value.includes(id)))
  const sideSelection = computed(() => sidePanes.value.includes(rail.value.sideSelection!) ? rail.value.sideSelection : sidePanes.value[0])
  const focusSelection = computed(() => focusPanes.value.includes(rail.value.focusSelection!) ? rail.value.focusSelection : focusPanes.value[0])
  function movePane(id: RailTabId, focus: boolean) {
    const ids = focus ? [...new Set([...(rail.value.focusPanes ?? []), id])] : (rail.value.focusPanes ?? []).filter(tab => tab !== id)
    manual({ focusPanes: ids, layout: ids.length ? 'focus' : 'split', ...(focus ? { focusSelection: id } : { sideSelection: id }) })
  }
  function moveAll(focus: boolean) {
    manual({ focusPanes: focus ? [...paneIds.value] : [], layout: focus ? 'focus' : 'split' })
  }
  function paneVisible(id: RailTabId) { return open.value && (sideSelection.value === id || (focused.value && focusSelection.value === id)) }
  const opened = computed(() => rail.value.opened)
  const diffSource = computed({ get: () => rail.value.diffSource, set: (value) => manual({ diffSource: value }) })

  /** Share of the space beside the sessions list. One preference for every session. */
  const width = ref(clampRailWidth(Number(read(WIDTH_KEY) ?? NaN)))
  function setWidth(value: number) {
    width.value = clampRailWidth(value)
    write(WIDTH_KEY, String(width.value))
  }

  /** The panel is the main view and the chat floats over it. */
  const focused = computed(() => rail.value.open && rail.value.layout === 'focus')
  function toggleFocus() {
    manual({ open: true }); moveAll(!focused.value)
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
  const browserPages = ref<Record<string, BrowserTab>>({})
  function syncBrowserPanes(id: string, tabs: BrowserTab[]) {
    for (const [key, tab] of Object.entries(browserPages.value)) if (tab.sessionLocalId === id) delete browserPages.value[key]
    for (const tab of tabs) browserPages.value[tab.id] = tab
    const state = rails.value.get(id) ?? defaultRail()
    const current = new Set(tabs.map(tab => `browser:${tab.id}` as RailTabId))
    const panes = [...(state.panes ?? []).filter(pane => (pane !== 'browser' || !tabs.length) && (!pane.startsWith('browser:') || current.has(pane))), ...current]
    const selected = tabs.find(tab => tab.id === browserTabs.value[id]) ?? tabs.at(-1)
    const concrete: RailTabId | undefined = selected ? `browser:${selected.id}` : undefined
    const resolve = (pane: RailTabId | undefined) => pane === 'browser' && concrete ? concrete : pane
    const focusPanes = (state.focusPanes ?? []).map(pane => resolve(pane)!).filter(pane => panes.includes(pane))
    update(id, { panes: [...new Set(panes)], focusPanes, sideSelection: resolve(state.sideSelection), focusSelection: resolve(state.focusSelection), ...(state.tab === 'browser' && concrete ? { tab: concrete } : {}), ...((state.focusPanes?.length && !focusPanes.length) ? { layout: 'split' } : {}) })
  }
  const visibleBrowserIds = computed(() => paneIds.value.filter(id => id.startsWith('browser:') && paneVisible(id)).map(id => id.slice(8)))


  function reveal(tab: RailTabId, id = sessionId.value) {
    if (tab === 'browser' && id) {
      const pages = Object.values(browserPages.value).filter(page => page.sessionLocalId === id)
      const selected = pages.find(page => page.id === browserTabs.value[id]) ?? pages.at(-1)
      if (selected) tab = `browser:${selected.id}`
    }
    manual({ open: true, tab }, id)
  }
  /** Set until the diff pane has scrolled to it. */
  const revealFile = ref<{ file: string; sources: FileDiffSource[] } | null>(null)
  // The file belongs to the session it was clicked in.
  watch(sessionId, () => { revealFile.value = null }, { flush: 'sync' })
  function openDiff(source: DiffSource) {
    revealFile.value = null
    manual({ open: true, tab: 'diff', diffSource: source })
  }
  /** Shows the file in the first of `sources` that has it. */
  function openFileDiff(file: string, sources: FileDiffSource[] = ['branch', 'uncommitted']) {
    openDiff({ kind: sources[0]! })
    revealFile.value = { file, sources }
  }
  function openFile(path: string, line?: number) {
    manual(openFileTab({ ...rail.value, tab: activeTab.value }, path, line))
  }
  function openAgent(target: AgentTarget) {
    manual(openAgentTab({ ...rail.value, tab: activeTab.value }, target))
  }
  function openSubagents() {
    const next = openSubagentsTab({ ...rail.value, tab: activeTab.value })
    manual({ open: next.open, tab: next.tab, opened: next.opened })
  }

  function showAutomaticSubagents(id: string, { canSplit, hasRepository }: { canSplit: boolean; hasRepository: boolean }) {
    if (id !== sessionId.value) return
    const state = { ...rail.value, tab: activeTab.value }
    const emptyFiles = state.open && state.tab === 'files' && !hasRepository
    if ((canSplit && canAutoOpen(state)) || emptyFiles) {
      const next = openSubagentsTab(state)
      update(id, { open: next.open, tab: next.tab, opened: next.opened })
    } else if (!state.opened.some((tab) => tab.kind === 'subagents')) {
      // Make the workers visible in the tab strip while preserving the current view.
      update(id, { opened: openSubagentsTab(state).opened })
    }
  }

  function reopenPluginTab(id: PluginTabId) {
    manual({ open: true, tab: id, closedPluginTabs: rail.value.closedPluginTabs?.filter(tab => tab !== id) })
  }
  function closeTab(id: RailTabId) {
    if (id.startsWith('browser:')) void window.agentkeeper.browser.close(id.slice(8)).catch(() => {})
    const state = isPluginTabId(id) ? rail.value : closeOpenTab(rail.value, id)
    const panes = paneIds.value.filter(tab => tab !== id)
    const focusPanes = (rail.value.focusPanes ?? []).filter(tab => tab !== id)
    manual({ ...state, open: true, panes, focusPanes, layout: focusPanes.length ? 'focus' : 'split', tab: panes.includes(state.tab) ? state.tab : panes[0] ?? 'files', ...(isPluginTabId(id) ? { closedPluginTabs: [...(rail.value.closedPluginTabs ?? []), id] } : {}) })
  }
  const canCloseActiveTab = computed(() => paneIds.value.includes(activeTab.value))
  const triggerGitAnalyze = ref(0)

  function openGitChanges() {
    reveal('git')
    triggerGitAnalyze.value++
  }

  return { browserPages, syncBrowserPanes, visibleBrowserIds, paneIds, sidePanes, focusPanes, sideSelection, focusSelection, movePane, moveAll, paneVisible, sessionId, autoDiffCandidate, showAutomaticDiff, open, pluginTabs, closedPluginTabs, reopenPluginTab, canCloseActiveTab, activeTab, opened, diffSource, width, setWidth, focused, toggleFocus, chatCollapsed, chatPlacement, placeChat, pendingAttachments, browserTabs, shownBrowserTab, reveal, pendingReview, revealFile, openDiff, openFileDiff, openFile, openAgent, openSubagents, showAutomaticSubagents, closeTab, triggerGitAnalyze, openGitChanges }
})
