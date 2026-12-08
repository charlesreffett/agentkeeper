const STORAGE_KEY = 'agentkeeper:usage:seriesSlots'
const SLOTS = 8

function load(): Map<string, number> {
  try {
    return new Map(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as Array<[string, number]>)
  } catch {
    return new Map()
  }
}

const remembered = load()

/** Colour follows the entity, never its rank: a key keeps the slot it was
 *  first given across ranges and filters, and only moves when another visible
 *  key already holds that slot. */
export function assignSeriesSlots(keys: readonly string[]): Map<string, number> {
  const out = new Map<string, number>()
  const taken = new Set<number>()
  for (const key of keys) {
    const slot = remembered.get(key)
    if (slot !== undefined && !taken.has(slot)) {
      out.set(key, slot)
      taken.add(slot)
    }
  }
  for (const key of keys) {
    if (out.has(key)) continue
    let slot = 0
    while (taken.has(slot) && slot < SLOTS - 1) slot++
    out.set(key, slot)
    taken.add(slot)
    remembered.set(key, slot)
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...remembered]))
  } catch { /* storage full or unavailable — colours just won't persist */ }
  return out
}

export function seriesColor(slot: number | undefined): string {
  return slot === undefined ? 'var(--usage-other)' : `var(--usage-series-${slot + 1})`
}
