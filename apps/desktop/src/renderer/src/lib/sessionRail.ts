import type { DiffSource } from '@shared/diffs'

export const RAIL_TABS = ['files', 'git', 'diff', 'browser'] as const
export type RailTab = (typeof RAIL_TABS)[number]

/** What one session's right panel remembers. */
export interface SessionRail {
  open: boolean
  tab: RailTab
  diffSource: DiffSource
}

/** Sessions deleted while the app was closed leave entries behind; the oldest go first. */
export const MAX_RAILS = 200

export const RAIL_WIDTH = { default: 0.42, min: 0.2, max: 0.8, step: 0.02 } as const

export function defaultRail(): SessionRail {
  return { open: false, tab: 'files', diffSource: { kind: 'uncommitted' } }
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

export function parseRails(json: string | null): Map<string, SessionRail> {
  const rails = new Map<string, SessionRail>()
  let entries: unknown
  try { entries = JSON.parse(json ?? '[]') } catch { return rails }
  if (!Array.isArray(entries)) return rails
  for (const entry of entries.slice(-MAX_RAILS)) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue
    const raw = (entry[1] ?? {}) as Record<string, unknown>
    const fallback = defaultRail()
    rails.set(entry[0], {
      open: raw['open'] === true,
      tab: RAIL_TABS.find((tab) => tab === raw['tab']) ?? fallback.tab,
      diffSource: parseDiffSource(raw['diffSource']) ?? fallback.diffSource,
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
