import type { DiffSource } from '@shared/diffs'

export const RAIL_TABS = ['files', 'git', 'diff', 'browser', 'terminal'] as const
export type RailTab = (typeof RAIL_TABS)[number]

export type OpenTabId = `file:${string}` | `agent:${string}` | 'subagents'
export type PluginTabId = `plugin:${string}:${string}`
export type RailTabId = RailTab | `browser:${string}` | OpenTabId | PluginTabId

export const pluginTabId = (pluginId: string, contributionId: string): PluginTabId =>
  `plugin:${encodeURIComponent(pluginId)}:${encodeURIComponent(contributionId)}`

/** What the rail showed when a tab was opened, and shows again once it is closed. */
export interface RailOrigin {
  open: boolean
  tab: RailTabId
}

export interface FileTab {
  kind: 'file'
  id: OpenTabId
  /** Relative to the session's worktree. */
  path: string
  line?: number
  from: RailOrigin
}

export interface AgentTarget {
  agentLocalId: string
  /** Set for a subagent, which `agentLocalId` started with this tool call. */
  subagent?: { toolUseId: string; name: string }
}

export interface AgentTab extends AgentTarget {
  kind: 'agent'
  id: OpenTabId
  from: RailOrigin
}

/** A tab that can be closed. */
export type OpenTab = FileTab | AgentTab | { kind: 'subagents'; id: 'subagents'; from: RailOrigin }

/** What one session's right panel remembers. */
export type PaneRegion = 'focus-top' | 'focus-bottom' | 'side-top' | 'side-bottom'
export const PANE_REGIONS: PaneRegion[] = ['focus-top', 'focus-bottom', 'side-top', 'side-bottom']

export interface PaneDropTarget {
  id: string
  region: PaneRegion
}

/** Drop targets describe the layout after removing the tab being dragged. */
export function paneDropTargets(panes: RailTabId[], placements: Partial<Record<RailTabId, PaneRegion>>, dragged: RailTabId | null, active: RailTabId): PaneDropTarget[] {
  const sidebar = panes.filter(id => id !== dragged && (placements[id] ?? 'side-top').startsWith('side'))
  const targets: PaneDropTarget[] = [
    { id: 'focus-top', region: 'focus-top' },
    { id: 'focus-bottom', region: 'focus-bottom' },
  ]
  if (!sidebar.length) return [...targets, { id: 'side', region: 'side-top' }]
  const join = sidebar.includes(active) ? placements[active] ?? 'side-top'
    : sidebar.some(id => (placements[id] ?? 'side-top') === 'side-top') ? 'side-top' : 'side-bottom'
  return [...targets,
    { id: 'side-top', region: 'side-top' },
    { id: 'side-middle', region: join },
    { id: 'side-bottom', region: 'side-bottom' },
  ]
}

export interface PaneDropPreview {
  id: string
  region: PaneRegion
  left: number
  top: number
  width: number
  height: number
}

/** Resolve one hovered destination. Hit zones and preview bounds are separate:
 * the sidebar's center joins its tabs and previews the entire sidebar.
 * A prospective sidebar hit zone must not reserve space in main previews. */
export function paneDropPreview(targets: PaneDropTarget[], x: number, y: number, sideWidth: number, occupied: Partial<Record<PaneRegion, PaneRect>> = {}, visibleSidebarWidth = sideWidth): PaneDropPreview | null {
  if (x < 0 || x > 1 || y < 0 || y > 1) return null
  const left = 1 - sideWidth
  if (x >= left) {
    const edge = y < 0.25 ? 'side-top' : y > 0.75 ? 'side-bottom' : ''
    const target = targets.find(target => target.id === edge)
      ?? targets.find(target => target.id === 'side-middle' || target.id === 'side')
    if (!target) return null
    const split = target.id === 'side-top' || target.id === 'side-bottom'
    const rect = occupied[target.region]
    if (rect) return { ...target, ...rect }
    return { ...target, left, top: target.id === 'side-bottom' ? 0.5 : 0, width: sideWidth, height: split ? 0.5 : 1 }
  }
  const top = occupied['focus-top']
  const bottom = occupied['focus-bottom']
  const start = top ? top.top + top.height : 0
  const end = bottom?.top ?? 1
  const region = top && y <= start ? 'focus-top' : bottom && y >= end ? 'focus-bottom'
    : y < (start + end) / 2 ? 'focus-top' : 'focus-bottom'
  const target = targets.find(target => target.region === region)
  const rect = occupied[region]
  return target ? { ...target, ...(rect ?? { left: 0, top: region === 'focus-top' ? start : (start + end) / 2, width: 1 - visibleSidebarWidth, height: (end - start) / 2 }) } : null
}

export interface PaneRect { left: number; top: number; width: number; height: number }
export const SIDEBAR_MIN_WIDTH = 280
export const SESSION_MIN_SIZE = { width: 352, height: 320 } as const

export function fitSidebarWidth(width: number, preferred: number) {
  const room = Math.max(1, width)
  const max = Math.max(0, 1 - SESSION_MIN_SIZE.width / room)
  return Math.min(max, Math.max(SIDEBAR_MIN_WIDTH / room, preferred))
}

/** Apply pixel minimums to the session, not percentage caps to its neighbors. */
export function fitPaneSizes(width: number, height: number, sizes: { top: number; bottom: number; side: number }, sidebarOpen = sizes.side > 0) {
  const verticalRoom = Math.max(0, 1 - SESSION_MIN_SIZE.height / Math.max(1, height))
  const total = sizes.top + sizes.bottom
  const scale = total > verticalRoom ? verticalRoom / total : 1
  return {
    top: sizes.top * scale,
    bottom: sizes.bottom * scale,
    side: sidebarOpen ? fitSidebarWidth(width, sizes.side) : 0,
  }
}

/** Main and sidebar columns split independently. */
export function paneRegionRect(region: PaneRegion, top: number, bottom: number, sideWidth: number, sideSplit?: number) {
  if (region === 'focus-top') return { left: 0, top: 0, width: 1 - sideWidth, height: top }
  if (region === 'focus-bottom') return { left: 0, top: 1 - bottom, width: 1 - sideWidth, height: bottom }
  const split = sideSplit ?? 1
  const lower = region === 'side-bottom' && sideSplit !== undefined
  return { left: 1 - sideWidth, top: lower ? split : 0, width: sideWidth, height: lower ? 1 - split : split }
}

export interface SessionRail {
  /** Last region for each pane, including closed panes; panes is the open inventory. */
  expandedRegion?: PaneRegion
  regionSizes?: { top: number; bottom: number; side: number }
  paneRegions?: Partial<Record<RailTabId, PaneRegion>>
  regionSelections?: Partial<Record<PaneRegion, RailTabId>>
  open: boolean
  panes?: RailTabId[]
  autoDiff?: 'used' | 'manual'
  closedPluginTabs?: PluginTabId[]
  tab: RailTabId
  opened: OpenTab[]
  diffSource: DiffSource
  /** Whether the floating chat is shrunk to its bar. */
  chatCollapsed: boolean
}

/** Sessions deleted while the app was closed leave entries behind; the oldest go first. */
export const MAX_RAILS = 400

export const RAIL_WIDTH = { default: 0.42, min: 0, max: 1, step: 0.02 } as const

export function defaultRail(): SessionRail {
  return { open: false, panes: [], paneRegions: {}, regionSelections: {}, tab: 'files', opened: [], diffSource: { kind: 'uncommitted' }, chatCollapsed: false }
}

function openTab(rail: SessionRail, tab: Omit<FileTab, 'from'> | Omit<AgentTab, 'from'> | { kind: 'subagents'; id: 'subagents' }): SessionRail {
  const { id } = tab
  const existing = rail.opened.find((other) => other.id === id)
  // Following a link to the tab already on screen must not make it its own origin.
  const origin = rail.tab === id ? existing?.from.tab ?? 'files' : rail.tab
  const from = rail.open && rail.tab === id && existing ? existing.from : { open: rail.open, tab: origin }
  const opened: OpenTab = { ...tab, from }
  return { ...rail, open: true, tab: id, opened: existing ? rail.opened.map((other) => (other === existing ? opened : other)) : [...rail.opened, opened] }
}

export function openFileTab(rail: SessionRail, path: string, line?: number): SessionRail {
  return openTab(rail, { kind: 'file', id: `file:${path}`, path, ...(line ? { line } : {}) })
}

const agentTabId = ({ agentLocalId, subagent }: AgentTarget): OpenTabId => `agent:${subagent?.toolUseId ?? agentLocalId}`

export function openAgentTab(rail: SessionRail, { agentLocalId, subagent }: AgentTarget): SessionRail {
  return openTab(rail, { kind: 'agent', id: agentTabId({ agentLocalId, subagent }), agentLocalId, ...(subagent ? { subagent } : {}) })
}

export function openSubagentsTab(rail: SessionRail): SessionRail {
  return openTab(rail, { kind: 'subagents', id: 'subagents' })
}

export function closeOpenTab(rail: SessionRail, id: RailTabId): SessionRail {
  const closed = rail.opened.find((tab) => tab.id === id)
  if (!closed) return rail
  // Tabs opened from the closed one go back to where it would have.
  const opened = rail.opened.filter((tab) => tab !== closed).map((tab) => {
    if (tab.from.tab !== id) return tab
    return { ...tab, from: { open: tab.from.open, tab: closed.from.tab === tab.id ? 'files' as const : closed.from.tab } }
  })
  return rail.tab === id ? { ...rail, ...closed.from, opened } : { ...rail, opened }
}

function parseDiffSource(value: unknown): DiffSource | null {
  const source = (value ?? {}) as Record<string, unknown>
  switch (source['kind']) {
    case 'uncommitted': return { kind: 'uncommitted' }
    case 'branch': return typeof source['base'] === 'string' ? { kind: 'branch', base: source['base'] } : { kind: 'branch' }
    case 'range': return typeof source['base'] === 'string' && typeof source['head'] === 'string' ? { kind: 'range', base: source['base'], head: source['head'] } : null
    case 'commit': return typeof source['sha'] === 'string' ? { kind: 'commit', sha: source['sha'] } : null
    case 'turn': return typeof source['agent'] === 'string' && typeof source['turn'] === 'number' ? { kind: 'turn', agent: source['agent'], turn: source['turn'] } : null
    default: return null
  }
}

function parseOpenTab(raw: Record<string, any> | null): OpenTab | null {
  const from = { open: raw?.['from']?.open !== false, tab: raw?.['from']?.tab }
  if (raw?.['kind'] === 'file' && typeof raw['path'] === 'string' && raw['path']) {
    const { path, line } = raw
    return { kind: 'file', id: `file:${path}`, path, ...(Number.isInteger(line) && line > 0 ? { line } : {}), from }
  }
  if (raw?.['kind'] === 'subagents') return { kind: 'subagents', id: 'subagents', from }
  if (raw?.['kind'] === 'agent' && typeof raw['agentLocalId'] === 'string') {
    const { agentLocalId, subagent } = raw
    const target: AgentTarget = {
      agentLocalId,
      ...(typeof subagent?.toolUseId === 'string' && typeof subagent.name === 'string' ? { subagent: { toolUseId: subagent.toolUseId, name: subagent.name } } : {}),
    }
    return { kind: 'agent', id: agentTabId(target), ...target, from }
  }
  return null
}

function parseOpenTabs(value: unknown): OpenTab[] {
  if (!Array.isArray(value)) return []
  const tabs = new Map<string, OpenTab>()
  for (const raw of value) {
    const tab = parseOpenTab(raw)
    if (tab && !tabs.has(tab.id)) tabs.set(tab.id, tab)
  }
  const all = [...tabs.values()]
  return all.map((tab) => {
    const origin = parseTab(tab.from.tab, all)
    return { ...tab, from: { open: tab.from.open, tab: origin === tab.id ? 'files' : origin } }
  })
}

export function isPluginTabId(value: unknown): value is PluginTabId {
  return typeof value === 'string' && /^plugin:[^:]+:[^:]+$/.test(value)
}

function parseTab(value: unknown, opened: OpenTab[]): RailTabId {
  if (isPluginTabId(value) || (typeof value === 'string' && value.startsWith('browser:'))) return value as RailTabId
  return opened.find((tab) => tab.id === value)?.id ?? RAIL_TABS.find((tab) => tab === value) ?? 'files'
}

export function parseRails(json: string | null): Map<string, SessionRail> {
  const rails = new Map<string, SessionRail>()
  let entries: unknown
  try { entries = JSON.parse(json ?? '[]') } catch { return rails }
  if (!Array.isArray(entries)) return rails
  for (const entry of entries.slice(-MAX_RAILS)) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue
    const raw = (entry[1] ?? {}) as Record<string, unknown>
    const fallback = defaultRail()
    const opened = parseOpenTabs(raw['opened'])
    const closedPluginTabs = Array.isArray(raw['closedPluginTabs']) ? raw['closedPluginTabs'].filter(isPluginTabId) : []
    const state: SessionRail = {
      open: raw['open'] === true,
      panes: Array.isArray(raw['panes']) ? [...new Set(raw['panes'].filter((id): id is RailTabId => typeof id === 'string' && (id.startsWith('browser:') || RAIL_TABS.includes(id as RailTab) || opened.some(tab => tab.id === id) || isPluginTabId(id))))] : !((typeof raw['tab'] === 'string' && raw['tab'].startsWith('browser:')) || RAIL_TABS.includes(raw['tab'] as RailTab) || opened.some(tab => tab.id === raw['tab']) || isPluginTabId(raw['tab'])) ? [] : [parseTab(raw['tab'], opened), ...opened.map(tab => tab.id)],
      ...(PANE_REGIONS.includes(raw['expandedRegion'] as PaneRegion) ? { expandedRegion: raw['expandedRegion'] as PaneRegion } : {}),
      ...(raw['regionSizes'] && typeof raw['regionSizes'] === 'object' ? { regionSizes: Object.fromEntries(['top', 'bottom', 'side'].map(key => {
        const value = (raw['regionSizes'] as Record<string, unknown>)[key]
        return [key, typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.3]
      })) as SessionRail['regionSizes'] } : {}),
      paneRegions: {},
      regionSelections: {},
      ...(raw['autoDiff'] === 'used' || raw['autoDiff'] === 'manual' ? { autoDiff: raw['autoDiff'] } : {}),
      ...(closedPluginTabs.length ? { closedPluginTabs } : {}),
      tab: parseTab(raw['tab'], opened),
      opened,
      diffSource: parseDiffSource(raw['diffSource']) ?? fallback.diffSource,
      chatCollapsed: raw['chatCollapsed'] === true,
    }
    // Migrate older focus/side layouts once; only the region model is written back.
    const assignments = raw['paneRegions'] as Record<string, unknown> | undefined
    // Closed panes retain their placement without occupying a region.
    for (const [id, region] of Object.entries(assignments ?? {})) {
      if ((RAIL_TABS.includes(id as RailTab) || isPluginTabId(id) || /^(file|agent|browser):.+/.test(id)) && PANE_REGIONS.includes(region as PaneRegion)) {
        state.paneRegions![id as RailTabId] = region as PaneRegion
      }
    }
    const selections = raw['regionSelections'] as Record<string, unknown> | undefined
    for (const id of state.panes ?? []) {
      const saved = assignments?.[id]
      const focus = Array.isArray(raw['focusPanes']) ? raw['focusPanes'].includes(id) : raw['layout'] === 'focus'
      const bottom = Array.isArray(raw['bottomPanes']) && raw['bottomPanes'].includes(id)
      state.paneRegions![id] = PANE_REGIONS.includes(saved as PaneRegion) ? saved as PaneRegion : `${focus ? 'focus' : 'side'}-${bottom ? 'bottom' : 'top'}`
    }
    for (const region of PANE_REGIONS) {
      const candidate = selections?.[region] ?? raw[region.startsWith('focus') ? 'focusSelection' : 'sideSelection'] ?? raw['tab']
      const ids = state.panes?.filter(id => state.paneRegions?.[id] === region) ?? []
      const selected = ids.find(id => id === candidate) ?? ids[0]
      if (selected) state.regionSelections![region] = selected
    }
    rails.set(entry[0], state)
  }
  return rails
}

export function serializeRails(rails: ReadonlyMap<string, SessionRail>): string {
  return JSON.stringify([...rails].slice(-MAX_RAILS))
}

export function clampRailWidth(value: unknown): number {
  const width = typeof value === 'number' && Number.isFinite(value) ? value : RAIL_WIDTH.default
  return Math.min(RAIL_WIDTH.max, Math.max(RAIL_WIDTH.min, width))
}
