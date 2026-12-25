import type { BrowserTab } from '@shared/browser'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sessions = reactive<{ currentSession: { localId: string } | null; latestSuccessfulEdit?: { id: string; live: boolean } }>({ currentSession: null })
vi.mock('./sessions', () => ({ useSessionStore: () => sessions }))
const { useRightPanelStore } = await import('./rightPanel')

let saved: Map<string, string>
let deleted: (id: string) => void

function launch() {
  setActivePinia(createPinia())
  return useRightPanelStore()
}
const visit = (localId: string | null) => { sessions.currentSession = localId ? { localId } : null }

beforeEach(() => {
  saved = new Map()
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) })
  vi.stubGlobal('window', { agentkeeper: { sessions: { onDeleted: (cb: typeof deleted) => { deleted = cb; return () => {} } } } })
  sessions.latestSuccessfulEdit = undefined
  visit('a')
})

describe('right panel', () => {
  it('makes Agents visible from an empty rail and restores it after restart', () => {
    const panel = launch()
    panel.openSubagents()
    expect(panel.paneIds).toContain('subagents')
    expect(panel.paneVisible('subagents')).toBe(true)
    expect(launch().paneVisible('subagents')).toBe(true)
  })

  it('belongs to a session', () => {
    const panel = launch()
    panel.openDiff({ kind: 'turn', agent: 'x', turn: 2 })
    visit('b')
    expect([panel.open, panel.activeTab, panel.diffSource]).toEqual([false, 'files', { kind: 'uncommitted' }])
    panel.reveal('git')
    visit('a')
    expect([panel.open, panel.activeTab, panel.diffSource]).toEqual([true, 'diff', { kind: 'turn', agent: 'x', turn: 2 }])
  })

  it('keeps its tab while closed, and comes back after a restart', () => {
    const panel = launch()
    panel.reveal('browser')
    panel.open = false
    panel.setWidth(0.6)
    const restarted = launch()
    expect([restarted.open, restarted.activeTab, restarted.width]).toEqual([false, 'browser', 0.6])
  })

  it('opens and restores the Agents overview without replacing an open panel automatically', () => {
    const panel = launch()
    panel.showAutomaticSubagents('b', { canSplit: true, hasRepository: true })
    expect(panel.open).toBe(false)
    panel.reveal('browser')
    panel.showAutomaticSubagents('a', { canSplit: true, hasRepository: true })
    expect(panel.activeTab).toBe('browser')
    expect(panel.opened.map((tab) => tab.id)).toEqual(['subagents'])
    panel.openSubagents()
    expect(launch().activeTab).toBe('subagents')
    panel.closeTab('subagents')
    expect([panel.open, panel.activeTab]).toEqual([true, 'browser'])
    panel.open = false
    panel.showAutomaticSubagents('a', { canSplit: true, hasRepository: true })
    panel.closeTab('subagents')
    expect([panel.open, panel.activeTab]).toEqual([true, 'browser'])
  })

  it('selects Agents when a projectless session shows the empty Files panel', () => {
    const panel = launch()
    panel.reveal('files')
    panel.showAutomaticSubagents('a', { canSplit: true, hasRepository: false })
    expect([panel.open, panel.activeTab]).toEqual([true, 'subagents'])
    panel.closeTab('subagents')
    expect([panel.open, panel.activeTab]).toEqual([true, 'files'])
  })

  it('adds Agents without opening an overlay in a narrow layout', () => {
    const panel = launch()
    panel.showAutomaticSubagents('a', { canSplit: false, hasRepository: false })
    expect([panel.open, panel.activeTab]).toEqual([false, 'files'])
    expect(panel.opened.map((tab) => tab.id)).toEqual(['subagents'])
  })

  it('forgets a deleted session', () => {
    const panel = launch()
    panel.reveal('git')
    deleted('a')
    expect(panel.open).toBe(false)
    expect(launch().open).toBe(false)
  })

  it('opens a panel for another session without touching this one', () => {
    const panel = launch()
    panel.reveal('browser', 'b')
    expect(panel.open).toBe(false)
    visit('b')
    expect([panel.open, panel.activeTab]).toEqual([true, 'browser'])
  })

  it('does not carry a file to reveal into the next session', () => {
    const panel = launch()
    panel.openFileDiff('src/a.ts')
    expect(panel.revealFile).toEqual({ file: 'src/a.ts', sources: ['branch', 'uncommitted'] })
    visit('b')
    expect(panel.revealFile).toBeNull()
  })

  it('keeps file tabs per session and across restarts', () => {
    const panel = launch()
    panel.openFile('src/a.ts', 7)
    visit('b')
    expect(panel.opened).toEqual([])
    visit('a')
    const restarted = launch()
    expect([restarted.activeTab, restarted.opened[0]]).toEqual(['file:src/a.ts', { kind: 'file', id: 'file:src/a.ts', path: 'src/a.ts', line: 7, from: { open: false, tab: 'files' } }])
    restarted.closeTab('file:src/a.ts')
    expect([restarted.open, restarted.activeTab, restarted.opened]).toEqual([true, 'files', []])
  })

  it('keeps the layout per session, and the chat placement for all of them', () => {
    const panel = launch()
    panel.toggleFocus()
    expect([panel.open, panel.focused]).toEqual([true, true])
    panel.chatCollapsed = true
    panel.placeChat({ side: 'left', height: 0.4 })
    panel.open = false
    expect(panel.focused).toBe(false)
    visit('b')
    panel.reveal('git')
    expect([panel.focused, panel.chatCollapsed]).toEqual([false, false])
    visit('a')
    const restarted = launch()
    restarted.reveal('diff')
    expect([restarted.focused, restarted.chatCollapsed, restarted.chatPlacement]).toEqual([true, true, { side: 'left', edge: 'bottom', height: 0.4 }])
    restarted.toggleFocus()
    expect([restarted.open, restarted.focused]).toEqual([true, false])
  })

  it('consumes the first edit and lets manual choices win while the diff is loading', () => {
    const panel = launch()
    sessions.latestSuccessfulEdit = { id: 'a', live: true }
    expect(panel.autoDiffCandidate).toEqual({ id: 'a' })
    panel.reveal('browser')
    panel.showAutomaticDiff('a')
    expect(panel.activeTab).toBe('browser')

    visit('b')
    sessions.latestSuccessfulEdit = { id: 'b', live: true }
    panel.showAutomaticDiff('b')
    expect([panel.open, panel.activeTab]).toEqual([true, 'diff'])
    panel.open = false
    const restarted = launch()
    sessions.latestSuccessfulEdit = { id: 'b', live: true }
    expect(restarted.autoDiffCandidate).toBeUndefined()
    expect(restarted.open).toBe(false)
  })

  it('does not retry an edit observed in the background or read from history', () => {
    const panel = launch()
    sessions.latestSuccessfulEdit = { id: 'a', live: false }
    sessions.latestSuccessfulEdit = { id: 'b', live: true }
    sessions.latestSuccessfulEdit = { id: 'a', live: true }
    visit('b')
    sessions.latestSuccessfulEdit = { id: 'b', live: true }
    expect(panel.autoDiffCandidate).toBeUndefined()
  })

  it('respects manual setup saved before auto-open was introduced', () => {
    saved.set('agentkeeper.ui.rails', JSON.stringify([['a', { open: false, tab: 'files' }]]))
    const panel = launch()
    sessions.latestSuccessfulEdit = { id: 'a', live: true }
    expect(panel.autoDiffCandidate).toBeUndefined()
  })

  it('does nothing without a session', () => {
    visit(null)
    const panel = launch()
    panel.openFile('src/a.ts')
    panel.reveal('git')
    panel.toggleFocus()
    panel.open = true
    expect(panel.open).toBe(false)
    expect(saved.size).toBe(0)
  })
})

 describe('pane placement', () => {
  it('starts with the pane picker and returns to it after closing the last pane', () => {
    const panel = launch()
    panel.open = true
    expect(panel.paneIds).toEqual([])
    panel.reveal('browser')
    panel.closeTab('browser')
    expect(panel.open).toBe(true)
    expect(panel.paneIds).toEqual([])
  })
  it('docks a main pane while preserving an independent side selection', () => {
    const panel = launch()
    panel.reveal('files')
    panel.reveal('terminal')
    panel.reveal('browser')
    panel.movePane('browser', true)
    expect(panel.focused).toBe(false)
    expect(panel.regionSelection('focus-top')).toBe('browser')
    panel.activeTab = 'terminal'
    expect(panel.paneVisible('browser')).toBe(true)
    expect(panel.paneVisible('terminal')).toBe(true)
    expect(panel.paneVisible('files')).toBe(false)
    const restored = launch()
    expect(restored.regionSelection('focus-top')).toBe('browser')
    expect(restored.regionSelection('side-top')).toBe('terminal')
    restored.moveAll(false)
    expect(restored.focused).toBe(false)
    expect(restored.sidePanes).toEqual(['files', 'terminal', 'browser'])
  })
  it('restores the chat layout after the last focused pane closes', () => {
    const panel = launch()
    panel.reveal('browser')
    panel.reveal('files')
    panel.movePane('browser', true)
    panel.closeTab('browser')
    expect(panel.focused).toBe(false)
    expect(panel.sidePanes).toEqual(['files'])
  })
})

 describe('pane groups across sessions', () => {
  it('keeps focus placement separate for each session', () => {
    const panel = launch()
    panel.reveal('files')
    panel.reveal('browser')
    panel.movePane('browser', true)
    visit('b')
    panel.reveal('terminal')
    expect(panel.focused).toBe(false)
    expect(panel.paneIds).toEqual(['terminal'])
    visit('a')
    expect(panel.focusPanes).toEqual(['browser'])
    expect(panel.sidePanes).toEqual(['files'])
    expect(panel.paneVisible('browser')).toBe(true)
  })
  it('keeps both group selections when an inactive pane is closed', () => {
    const panel = launch()
    panel.reveal('files')
    panel.reveal('terminal')
    panel.reveal('browser')
    panel.movePane('browser', true)
    panel.activeTab = 'terminal'
    panel.closeTab('files')
    expect(panel.regionSelection('side-top')).toBe('terminal')
    expect(panel.regionSelection('focus-top')).toBe('browser')
    expect(panel.paneVisible('terminal')).toBe(true)
    expect(panel.paneVisible('browser')).toBe(true)
  })
})

 describe('browser pane tabs', () => {
  it('tracks page titles and supports one browser page in each group', () => {
    const panel = launch()
    const pages = ['first', 'second'].map(id => ({ id, sessionLocalId: 'a', title: id, url: 'about:blank', owner: 'user' } as BrowserTab))
    panel.syncBrowserPanes('a', pages)
    panel.reveal('browser:first')
    panel.movePane('browser:first', true)
    panel.reveal('browser:second')
    expect(panel.paneVisible('browser:first')).toBe(true)
    expect(panel.paneVisible('browser:second')).toBe(true)
    expect(panel.visibleBrowserIds).toEqual(['first', 'second'])
    expect(launch().focusPanes).toEqual(['browser:first'])
    panel.syncBrowserPanes('a', [pages[1]!])
    expect(panel.paneIds).toEqual(['browser:second'])
    expect(panel.browserPages.first).toBeUndefined()
  })

  const page = (id: string, change: Partial<BrowserTab> = {}) => ({ id, sessionLocalId: 'a', title: id, url: 'http://localhost/', owner: 'user', error: null, ...change }) as BrowserTab

  it('shows a pop-up in place of the page that opened it', () => {
    const panel = launch()
    panel.syncBrowserPanes('a', [page('first')])
    panel.reveal('browser:first')
    panel.syncBrowserPanes('a', [page('first'), page('popup')], 'popup')
    expect([panel.activeTab, panel.visibleBrowserIds]).toEqual(['browser:popup', ['popup']])
    panel.syncBrowserPanes('a', [page('first'), page('popup'), page('background')])
    expect(panel.visibleBrowserIds).toEqual(['popup'])
  })

  it('does not let a pop-up open the panel or replace another kind of tab', () => {
    const panel = launch()
    panel.syncBrowserPanes('a', [page('first')])
    panel.reveal('browser:first')
    panel.reveal('files')
    panel.syncBrowserPanes('a', [page('first'), page('popup')], 'popup')
    expect([panel.activeTab, panel.visibleBrowserIds]).toEqual(['files', []])
    panel.reveal('browser')
    expect(panel.visibleBrowserIds).toEqual(['popup'])
    panel.open = false
    panel.syncBrowserPanes('a', [page('first'), page('popup'), page('later')], 'later')
    expect(panel.open).toBe(false)
  })

  it('follows an agent to its new tab only from another agent tab', () => {
    const panel = launch()
    const mine = page('mine')
    const agents = ['one', 'two', 'three'].map((id) => page(id, { owner: 'agent' }))
    panel.syncBrowserPanes('a', [mine])
    panel.reveal('browser:mine')
    panel.syncBrowserPanes('a', [mine, agents[0]!], 'one')
    expect(panel.visibleBrowserIds).toEqual(['mine'])
    panel.reveal('browser:one')
    panel.browserTabs['a'] = 'one'
    panel.syncBrowserPanes('a', [mine, ...agents.slice(0, 2)], 'two')
    expect(panel.visibleBrowserIds).toEqual(['two'])
  })

  it('returns to the neighbor when a page is closed or closes itself', () => {
    const close = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', { agentkeeper: { ...window.agentkeeper, browser: { close } } })
    const panel = launch()
    const pages = ['first', 'second', 'third'].map((id) => page(id))
    panel.reveal('files')
    panel.syncBrowserPanes('a', pages)
    panel.reveal('browser:third')
    panel.closeTab('browser:third')
    expect(close).toHaveBeenCalledWith('third')
    expect([panel.activeTab, panel.visibleBrowserIds]).toEqual(['browser:second', ['second']])
    panel.syncBrowserPanes('a', [pages[0]!])
    expect([panel.activeTab, panel.visibleBrowserIds]).toEqual(['browser:first', ['first']])
    panel.reveal('files')
    panel.closeTab('browser:first')
    expect(panel.activeTab).toBe('files')
  })

  it('hides a page that failed to load, so the pane can explain why', () => {
    const panel = launch()
    panel.syncBrowserPanes('a', [page('first')])
    panel.reveal('browser:first')
    panel.syncBrowserPanes('a', [page('first', { error: 'ERR_UNSAFE_PORT' })])
    expect([panel.paneVisible('browser:first'), panel.visibleBrowserIds]).toEqual([true, []])
    panel.syncBrowserPanes('a', [page('first')])
    expect(panel.visibleBrowserIds).toEqual(['first'])
  })
})

 describe('legacy browser selections', () => {
  it('resolves a revealed browser to a concrete visible pane', () => {
    const panel = launch()
    panel.syncBrowserPanes('a', [{ id: 'page', sessionLocalId: 'a', title: 'Page' } as BrowserTab])
    panel.reveal('browser')
    expect(panel.activeTab).toBe('browser:page')
    expect(panel.visibleBrowserIds).toEqual(['page'])
  })
  it('migrates a focused legacy pane when browser pages load', () => {
    const panel = launch()
    panel.reveal('browser')
    panel.movePane('browser', true)
    panel.syncBrowserPanes('a', [{ id: 'page', sessionLocalId: 'a', title: 'Page' } as BrowserTab])
    expect(panel.regionSelection('focus-top')).toBe('browser:page')
    expect(panel.focusPanes).toEqual(['browser:page'])
    expect(panel.focused).toBe(false)
    expect(panel.visibleBrowserIds).toEqual(['page'])
    expect(panel.paneIds).not.toContain('browser')
  })
})

describe('pane regions', () => {
  it('selects each region independently and restores assignments', () => {
    const panel = launch()
    for (const id of ['files', 'git', 'diff', 'terminal'] as const) panel.reveal(id)
    panel.moveToRegion('files', 'focus-top')
    panel.moveToRegion('diff', 'focus-bottom')
    panel.moveToRegion('terminal', 'side-bottom')
    for (const id of ['files', 'git', 'diff', 'terminal'] as const) expect(panel.paneVisible(id)).toBe(true)
    const restored = launch()
    expect(restored.regionPanes('focus-bottom')).toEqual(['diff'])
    expect(restored.regionPanes('side-bottom')).toEqual(['terminal'])
    expect(restored.paneVisible('diff')).toBe(true)
    restored.moveToRegion('diff', 'focus-top')
    expect(restored.regionPanes('focus-bottom')).toEqual([])
    expect(restored.regionSelection('focus-top')).toBe('diff')
    restored.closeTab('diff')
    expect(restored.regionSelection('focus-top')).toBe('files')
    restored.moveToRegion('files', 'side-bottom')
    expect(restored.focused).toBe(false)
    expect(restored.regionPanes('focus-top')).toEqual([])
  })

  it('reveals an existing bottom tab without moving it or hiding the top tab', () => {
    const panel = launch()
    panel.reveal('files')
    panel.reveal('git')
    panel.moveToRegion('git', 'side-bottom')
    panel.reveal('files')
    expect(panel.paneVisible('files')).toBe(true)
    expect(panel.paneVisible('git')).toBe(true)
    panel.reveal('git')
    expect(panel.paneRegion('git')).toBe('side-bottom')
    panel.closeTab('git')
    expect(panel.regionPanes('side-bottom')).toEqual([])
    expect(panel.paneVisible('files')).toBe(true)
  })
})

it('keeps the region when a legacy browser tab resolves to a concrete page', () => {
  const panel = launch()
  panel.reveal('files')
  panel.reveal('browser')
  panel.moveToRegion('browser', 'focus-bottom')
  panel.syncBrowserPanes('a', [{ id: 'page', sessionLocalId: 'a', title: 'Page', url: 'https://example.com' } as BrowserTab])
  expect(panel.regionPanes('focus-bottom')).toEqual(['browser:page'])
  expect(panel.regionSelection('focus-bottom')).toBe('browser:page')
  expect(panel.paneVisible('files')).toBe(true)
  expect(panel.paneVisible('browser:page')).toBe(true)
})

describe('remembered pane regions', () => {
  it('restores a closed terminal after restart while an unmoved browser opens on the side', () => {
    const panel = launch()
    panel.reveal('terminal')
    panel.moveToRegion('terminal', 'focus-bottom')
    panel.closeTab('terminal')
    expect(panel.regionPanes('focus-bottom')).toEqual([])
    expect(panel.focused).toBe(false)
    // Browser synchronization and moving other tabs must preserve closed-pane memory.
    panel.syncBrowserPanes('a', [])
    panel.reveal('files')
    panel.moveAll(false)
    const restarted = launch()
    restarted.reveal('terminal')
    expect(restarted.regionSelection('focus-bottom')).toBe('terminal')
    expect(restarted.focused).toBe(false)
    restarted.reveal('browser')
    expect(restarted.paneRegion('browser')).toBe('side-top')
    expect(restarted.paneVisible('terminal')).toBe(true)
    expect(restarted.paneVisible('browser')).toBe(true)
    visit('b')
    restarted.reveal('terminal')
    expect(restarted.paneRegion('terminal')).toBe('side-top')
  })

  it('remembers individual files and updates their placement when moved again', () => {
    const panel = launch()
    panel.openFile('a.ts')
    panel.moveToRegion('file:a.ts', 'side-bottom')
    panel.closeTab('file:a.ts')
    const restarted = launch()
    restarted.openFile('a.ts')
    expect(restarted.paneRegion('file:a.ts')).toBe('side-bottom')
    restarted.openFile('b.ts')
    expect(restarted.paneRegion('file:b.ts')).toBe('side-top')
    restarted.moveToRegion('file:a.ts', 'focus-top')
    restarted.closeTab('file:a.ts')
    restarted.openFile('a.ts')
    expect(restarted.paneRegion('file:a.ts')).toBe('focus-top')
  })

  it('uses the last browser region for a new page after all browser pages close', () => {
    vi.stubGlobal('window', { agentkeeper: { ...window.agentkeeper, browser: { close: vi.fn().mockResolvedValue(undefined) } } })
    const panel = launch()
    panel.syncBrowserPanes('a', [{ id: 'first', sessionLocalId: 'a' } as BrowserTab])
    panel.moveToRegion('browser:first', 'side-bottom')
    panel.closeTab('browser:first')
    panel.syncBrowserPanes('a', [])
    const restarted = launch()
    restarted.syncBrowserPanes('a', [{ id: 'next', sessionLocalId: 'a' } as BrowserTab])
    restarted.reveal('browser:next')
    expect(restarted.paneRegion('browser:next')).toBe('side-bottom')
    expect(restarted.paneVisible('browser:next')).toBe(true)
    expect(restarted.paneIds).not.toContain('browser:first')
  })
})

describe('explicit pane expansion', () => {
  it('expands and restores a region without changing placement, and restores chat on close', () => {
    const panel = launch()
    panel.reveal('terminal')
    panel.moveToRegion('terminal', 'focus-bottom')
    panel.reveal('files')
    expect(panel.focused).toBe(false)
    expect(panel.paneVisible('files')).toBe(true)
    panel.expandRegion('focus-bottom')
    expect(panel.focused).toBe(true)
    expect(panel.paneVisible('files')).toBe(false)
    expect(panel.paneVisible('terminal')).toBe(true)
    const restarted = launch()
    expect(restarted.focused).toBe(true)
    restarted.expandRegion('focus-bottom')
    expect(restarted.focused).toBe(false)
    expect(restarted.paneRegion('terminal')).toBe('focus-bottom')
    restarted.expandRegion('focus-bottom')
    restarted.closeTab('terminal')
    expect(restarted.focused).toBe(false)
    restarted.reveal('terminal')
    expect(restarted.focused).toBe(false)
  })

  it('expands side panes and persists clamped divider sizes', () => {
    const panel = launch()
    panel.reveal('files')
    panel.expandRegion('side-top')
    expect(panel.focused).toBe(true)
    panel.moveToRegion('files', 'focus-top')
    expect(panel.focused).toBe(false)
    panel.setRegionSize('top', 0.9)
    panel.setRegionSize('bottom', 0.01)
    panel.setRegionSize('side', 0.7)
    expect(launch().regionSizes).toEqual({ top: 0.9, bottom: 0.01, side: 0.7 })
  })
})
