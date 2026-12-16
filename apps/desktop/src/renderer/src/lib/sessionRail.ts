import type { DiffSource } from '@shared/diffs'

export const RAIL_TABS = ['files', 'git', 'diff', 'browser'] as const
export type RailTab = (typeof RAIL_TABS)[number]

export type FileTabId = `file:${string}`
export type RailTabId = RailTab | FileTabId

/** What the rail showed when a file was opened, and shows again once it is closed. */
export interface RailOrigin {
  open: boolean
  tab: RailTabId
}

export interface FileTab {
  id: FileTabId
  /** Relative to the session's worktree. */
  path: string
  line?: number
  from: RailOrigin
}

/** What one session's right panel remembers. */
export interface SessionRail {
  open: boolean
  tab: RailTabId
  files: FileTab[]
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
  return { open: false, tab: 'files', files: [], diffSource: { kind: 'uncommitted' }, layout: 'split', chatCollapsed: false }
}

export function openFileTab(rail: SessionRail, path: string, line?: number): SessionRail {
  const id: FileTabId = `file:${path}`
  const existing = rail.files.find((file) => file.id === id)
  // Following a link to the file already on screen must not make it its own origin.
  const tab = rail.tab === id ? existing?.from.tab ?? 'files' : rail.tab
  const from = rail.open && rail.tab === id && existing ? existing.from : { open: rail.open, tab }
  const file: FileTab = { id, path, from, ...(line ? { line } : {}) }
  return { ...rail, open: true, tab: id, files: existing ? rail.files.map((other) => (other === existing ? file : other)) : [...rail.files, file] }
}

export function closeFileTab(rail: SessionRail, id: RailTabId): SessionRail {
  const closed = rail.files.find((file) => file.id === id)
  if (!closed) return rail
  // Tabs opened from the closed one go back to where it would have.
  const files = rail.files.filter((file) => file !== closed).map((file) => {
    if (file.from.tab !== id) return file
    return { ...file, from: { open: file.from.open, tab: closed.from.tab === file.id ? 'files' as const : closed.from.tab } }
  })
  return rail.tab === id ? { ...rail, ...closed.from, files } : { ...rail, files }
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

function parseFiles(value: unknown): FileTab[] {
  if (!Array.isArray(value)) return []
  const entries = value.filter((file) => typeof file?.path === 'string' && file.path)
  const paths = [...new Set(entries.map((file) => file.path as string))]
  return paths.map((path) => {
    const raw = entries.find((file) => file.path === path)
    const id: FileTabId = `file:${path}`
    const tab = parseTab(raw.from?.tab, paths)
    return {
      id,
      path,
      ...(Number.isInteger(raw.line) && raw.line > 0 ? { line: raw.line as number } : {}),
      from: { open: raw.from?.open !== false, tab: tab === id ? 'files' : tab },
    }
  })
}

function parseTab(value: unknown, paths: string[]): RailTabId {
  const path = paths.find((path) => value === `file:${path}`)
  return path ? `file:${path}` : RAIL_TABS.find((tab) => tab === value) ?? 'files'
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
    const files = parseFiles(raw['files'])
    rails.set(entry[0], {
      open: raw['open'] === true,
      tab: parseTab(raw['tab'], files.map((file) => file.path)),
      files,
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
