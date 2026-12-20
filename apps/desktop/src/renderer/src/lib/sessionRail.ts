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
export interface SessionRail {
  open: boolean
  panes?: RailTabId[]
  focusPanes?: RailTabId[]
  sideSelection?: RailTabId
  focusSelection?: RailTabId
  autoDiff?: 'used' | 'manual'
  closedPluginTabs?: PluginTabId[]
  tab: RailTabId
  opened: OpenTab[]
  diffSource: DiffSource
  /** In `focus` the panel takes the whole space and the chat floats over it. */
  layout: 'split' | 'focus'
  /** Whether the floating chat is shrunk to its bar. */
  chatCollapsed: boolean
}

/** Sessions deleted while the app was closed leave entries behind; the oldest go first. */
export const MAX_RAILS = 200

export const RAIL_WIDTH = { default: 0.42, min: 0.2, max: 0.8, step: 0.02 } as const

export function defaultRail(): SessionRail {
  return { open: false, panes: [], focusPanes: [], tab: 'files', opened: [], diffSource: { kind: 'uncommitted' }, layout: 'split', chatCollapsed: false }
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
    rails.set(entry[0], {
      open: raw['open'] === true,
      panes: Array.isArray(raw['panes']) ? [...new Set(raw['panes'].filter((id): id is RailTabId => typeof id === 'string' && (id.startsWith('browser:') || RAIL_TABS.includes(id as RailTab) || opened.some(tab => tab.id === id) || isPluginTabId(id))))] : !((typeof raw['tab'] === 'string' && raw['tab'].startsWith('browser:')) || RAIL_TABS.includes(raw['tab'] as RailTab) || opened.some(tab => tab.id === raw['tab']) || isPluginTabId(raw['tab'])) ? [] : [parseTab(raw['tab'], opened), ...opened.map(tab => tab.id)],
      focusPanes: Array.isArray(raw['focusPanes']) ? raw['focusPanes'].filter((id): id is RailTabId => typeof id === 'string') : raw['layout'] === 'focus' ? [parseTab(raw['tab'], opened), ...opened.map(tab => tab.id)] : [],
      ...(raw['sideSelection'] !== undefined ? { sideSelection: parseTab(raw['sideSelection'], opened) } : {}),
      ...(raw['focusSelection'] !== undefined ? { focusSelection: parseTab(raw['focusSelection'], opened) } : {}),
      ...(raw['autoDiff'] === 'used' || raw['autoDiff'] === 'manual' ? { autoDiff: raw['autoDiff'] } : {}),
      ...(closedPluginTabs.length ? { closedPluginTabs } : {}),
      tab: parseTab(raw['tab'], opened),
      opened,
      diffSource: parseDiffSource(raw['diffSource']) ?? fallback.diffSource,
      layout: raw['layout'] === 'focus' ? 'focus' : 'split',
      chatCollapsed: raw['chatCollapsed'] === true,
    })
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
