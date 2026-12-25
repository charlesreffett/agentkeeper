import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, onScopeDispose, ref, watch } from 'vue'
import type { BrowserTab } from '@shared/browser'
import type { DiffSource } from '@shared/diffs'
import type { Attachment } from '@shared/ipc-contract'
import { clampRailWidth, closeOpenTab, defaultRail, isPluginTabId, openAgentTab, openFileTab, openSubagentsTab, parseRails, serializeRails, paneDropTargets, type PaneRegion, type AgentTarget, type PluginTabId, type RailTabId, type SessionRail } from '@/lib/sessionRail'
import { parsePlacement, type ChatPlacement } from '@/lib/floatingChat'
import { isRuntimeRef, LOCAL_RUNTIME_ID, runtimeOf } from '@shared/runtime-identity'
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

const runtimeOfSession = (id: string | null) => (isRuntimeRef(id) ? runtimeOf(id) : LOCAL_RUNTIME_ID)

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
      const region = next.paneRegions?.[change.tab] ?? 'side-top'
      next.paneRegions = { ...next.paneRegions, [change.tab]: region }
      next.regionSelections = { ...next.regionSelections, [region]: change.tab }
      if (next.expandedRegion && next.expandedRegion !== region) next.expandedRegion = undefined
    }
    if (next.expandedRegion && !(next.panes ?? []).some(tab => (next.paneRegions?.[tab] ?? 'side-top') === next.expandedRegion)) next.expandedRegion = undefined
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
    return !(state.panes ?? []).some(id => state.paneRegions?.[id]?.startsWith('focus')) && !state.open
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
  const sessionTabs = computed(() => contributions.sessionTabs(runtimeOfSession(sessionId.value)))
  const closedPluginTabs = computed(() => sessionTabs.value.filter(entry => rail.value.closedPluginTabs?.includes(entry.tabId)))
  const pluginTabs = computed(() => sessionTabs.value.filter(entry => !rail.value.closedPluginTabs?.includes(entry.tabId)))

  const activeTab = computed({
    get: () => {
      const tab = rail.value.tab
      return isPluginTabId(tab) && !pluginTabs.value.some(entry => entry.tabId === tab) ? 'files' : tab
    },
    set: (value: RailTabId) => manual({ tab: value }),
  })
  const paneIds = computed(() => (rail.value.panes ?? []).filter(id => !isPluginTabId(id) || pluginTabs.value.some(tab => tab.tabId === id)))
  function regionPanesOf(state: SessionRail, region: PaneRegion) {
    return (state.panes ?? []).filter(id => (state.paneRegions?.[id] ?? 'side-top') === region
      && (!isPluginTabId(id) || (!state.closedPluginTabs?.includes(id) && sessionTabs.value.some(tab => tab.tabId === id))))
  }
  function selectionOf(state: SessionRail, region: PaneRegion) {
    const ids = regionPanesOf(state, region)
    return ids.find(id => id === state.regionSelections?.[region]) ?? ids[0]
  }
  /** A closed page gives way to the tab next to it, as in a browser. */
  function withoutPage(state: SessionRail, id: RailTabId): SessionRail {
    const region = state.paneRegions?.[id] ?? 'side-top'
    const ids = regionPanesOf(state, region)
    const index = ids.indexOf(id)
    const neighbor = ids[index + 1] ?? ids[index - 1]
    const panes = (state.panes ?? []).filter(pane => pane !== id)
    return {
      ...state,
      panes,
      ...(neighbor && selectionOf(state, region) === id ? { regionSelections: { ...state.regionSelections, [region]: neighbor } } : {}),
      ...(state.tab === id ? { tab: neighbor ?? panes[0] ?? 'files' } : {}),
    }
  }
  const focusPanes = computed(() => paneIds.value.filter(id => paneRegion(id).startsWith('focus')))
  const sidePanes = computed(() => paneIds.value.filter(id => paneRegion(id).startsWith('side')))
  const draggingPane = ref<RailTabId | null>(null)
  const dropTargets = computed(() => paneDropTargets(paneIds.value, rail.value.paneRegions ?? {}, draggingPane.value, activeTab.value))
  function paneRegion(id: RailTabId): PaneRegion { return rail.value.paneRegions?.[id] ?? 'side-top' }
  function regionPanes(region: PaneRegion) { return regionPanesOf(rail.value, region) }
  function regionSelection(region: PaneRegion) { return selectionOf(rail.value, region) }
  function moveToRegion(id: RailTabId, region: PaneRegion) {
    if (!paneIds.value.includes(id)) return
    manual({ open: true, expandedRegion: undefined, paneRegions: { ...rail.value.paneRegions, [id]: region, ...(id.startsWith('browser:') ? { browser: region } : {}) },
      regionSelections: { ...rail.value.regionSelections, [region]: id } })
  }
  function movePane(id: RailTabId, focus: boolean) {
    moveToRegion(id, `${focus ? 'focus' : 'side'}-${paneRegion(id).endsWith('bottom') ? 'bottom' : 'top'}`)
  }
  function moveAll(focus: boolean) {
    const region: PaneRegion = focus ? 'focus-top' : 'side-top'
    manual({ paneRegions: { ...rail.value.paneRegions, ...Object.fromEntries(paneIds.value.map(id => [id, region])), ...(paneIds.value.some(id => id === 'browser' || id.startsWith('browser:')) ? { browser: region } : {}) }, regionSelections: { [region]: activeTab.value } })
  }
  function paneVisible(id: RailTabId) {
    const region = paneRegion(id)
    return open.value && (!focused.value || expandedRegion.value === region) && regionSelection(region) === id
  }
  const opened = computed(() => rail.value.opened)
  const diffSource = computed({ get: () => rail.value.diffSource, set: (value) => manual({ diffSource: value }) })

  /** Share of the space beside the sessions list. One preference for every session. */
  const width = ref(clampRailWidth(Number(read(WIDTH_KEY) ?? NaN)))
  function setWidth(value: number) {
    width.value = clampRailWidth(value)
    write(WIDTH_KEY, String(width.value))
  }

  /** The panel is the main view and the chat floats over it. */
  const expandedRegion = computed(() => rail.value.expandedRegion)
  const focused = computed(() => rail.value.open && !!expandedRegion.value && regionPanes(expandedRegion.value).length > 0)
  // An explicitly opened empty panel is a real sidebar column too.
  const sideVisible = computed(() => open.value && !focused.value && (sidePanes.value.length > 0 || paneIds.value.length === 0))
  function expandRegion(region: PaneRegion) {
    if (!regionPanes(region).length) return
    manual({ open: true, expandedRegion: focused.value && expandedRegion.value === region ? undefined : region })
  }
  const regionSizes = computed(() => rail.value.regionSizes ?? { top: 0.3, bottom: 0.3, side: 0.3 })
  function setRegionSizes(change: Partial<{ top: number; bottom: number; side: number }>) {
    const next = { ...regionSizes.value, ...change }
    for (const key of ['top', 'bottom', 'side'] as const) next[key] = Math.min(1, Math.max(0, next[key]))
    manual({ regionSizes: next })
  }
  function setRegionSize(key: 'top' | 'bottom' | 'side', value: number) { setRegionSizes({ [key]: value }) }
  function toggleFocus() {
    if (!paneIds.value.length) reveal(activeTab.value)
    if (focused.value) manual({ expandedRegion: undefined })
    else expandRegion(paneRegion(activeTab.value))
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
  /** `activate` names a tab that was just opened, perhaps by a page or an agent rather than the user. */
  function syncBrowserPanes(id: string, tabs: BrowserTab[], activate?: string) {
    for (const [key, tab] of Object.entries(browserPages.value)) if (tab.sessionLocalId === id) delete browserPages.value[key]
    for (const tab of tabs) browserPages.value[tab.id] = tab
    const activated = tabs.find(tab => tab.id === activate)
    // An agent opening a tab must not pull the user off the page they are on.
    const mayReplace = (page: BrowserTab | undefined) => activated?.owner === 'user' || !page || page.owner === 'agent'
    if (activated && mayReplace(tabs.find(tab => tab.id === browserTabs.value[id]))) browserTabs.value[id] = activated.id
    const current = new Set(tabs.map(tab => `browser:${tab.id}` as RailTabId))
    const state = (rails.value.get(id)?.panes ?? [])
      .filter(pane => pane.startsWith('browser:') && !current.has(pane))
      .reduce(withoutPage, rails.value.get(id) ?? defaultRail())
    const panes = [...(state.panes ?? []).filter(pane => pane !== 'browser' || !tabs.length), ...current]
    const selected = tabs.find(tab => tab.id === browserTabs.value[id]) ?? tabs.at(-1)
    const concrete: RailTabId | undefined = selected ? `browser:${selected.id}` : undefined
    const resolve = (pane: RailTabId | undefined) => pane === 'browser' && concrete ? concrete : pane
    const paneRegions = { ...state.paneRegions, ...Object.fromEntries(panes.map(pane => [pane, state.paneRegions?.[pane] ?? (pane.startsWith('browser:') ? state.paneRegions?.browser : undefined) ?? 'side-top'])) } as SessionRail['paneRegions']
    const regionSelections = Object.fromEntries(Object.entries(state.regionSelections ?? {}).map(([region, pane]) => [region, resolve(pane)]))
    const next: SessionRail = { ...state, panes: [...new Set(panes)], paneRegions, regionSelections, ...(state.tab === 'browser' && concrete ? { tab: concrete } : {}) }
    if (activated) {
      // A page can open one unasked, so it only ever takes the place of another page.
      const pane: RailTabId = `browser:${activated.id}`
      const region = paneRegions?.[pane] ?? 'side-top'
      const shown = selectionOf(next, region)
      if (shown?.startsWith('browser:') && mayReplace(browserPages.value[shown.slice(8)])) {
        next.regionSelections = { ...next.regionSelections, [region]: pane }
        if (next.tab === shown) next.tab = pane
      }
    }
    update(id, next)
  }
  /** Pages drawn over their pane. A failed one stays hidden, or it would cover the pane's explanation. */
  const visibleBrowserIds = computed(() => paneIds.value.filter(id => id.startsWith('browser:') && paneVisible(id)).map(id => id.slice(8)).filter(id => !browserPages.value[id]?.error))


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
    const next = openFileTab({ ...rail.value, tab: activeTab.value }, path, line)
    manual({ open: next.open, tab: next.tab, opened: next.opened })
  }
  function openAgent(target: AgentTarget) {
    const next = openAgentTab({ ...rail.value, tab: activeTab.value }, target)
    manual({ open: next.open, tab: next.tab, opened: next.opened })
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
    if (id.startsWith('browser:')) {
      void window.agentkeeper.browser.close(id.slice(8)).catch(() => {})
      return manual({ ...withoutPage(rail.value, id), open: true })
    }
    const state = isPluginTabId(id) ? rail.value : closeOpenTab(rail.value, id)
    const panes = paneIds.value.filter(tab => tab !== id)
    manual({ ...state, open: true, panes, tab: panes.includes(state.tab) ? state.tab : panes[0] ?? 'files', ...(isPluginTabId(id) ? { closedPluginTabs: [...(rail.value.closedPluginTabs ?? []), id] } : {}) })
  }
  const canCloseActiveTab = computed(() => paneIds.value.includes(activeTab.value))
  const triggerGitAnalyze = ref(0)

  function openGitChanges() {
    reveal('git')
    triggerGitAnalyze.value++
  }

  return { sideVisible, dropTargets, expandedRegion, expandRegion, regionSizes, setRegionSize, setRegionSizes, draggingPane, paneRegion, regionPanes, regionSelection, moveToRegion, browserPages, syncBrowserPanes, visibleBrowserIds, paneIds, sidePanes, focusPanes, movePane, moveAll, paneVisible, sessionId, autoDiffCandidate, showAutomaticDiff, open, pluginTabs, closedPluginTabs, reopenPluginTab, canCloseActiveTab, activeTab, opened, diffSource, width, setWidth, focused, toggleFocus, chatCollapsed, chatPlacement, placeChat, pendingAttachments, browserTabs, shownBrowserTab, reveal, pendingReview, revealFile, openDiff, openFileDiff, openFile, openAgent, openSubagents, showAutomaticSubagents, closeTab, triggerGitAnalyze, openGitChanges }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useRightPanelStore, import.meta.hot))
}
