const usd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const usdWhole = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 })

export function formatUsd(value: number): string {
  if (value > 0 && value < 0.01) return '<$0.01'
  return value >= 10_000 ? usdWhole.format(value) : usd.format(value)
}

export function formatTokens(value: number): string {
  return compact.format(value)
}

export function formatPercent(fraction: number): string {
  // A real but tiny share must not read as nothing.
  if (fraction > 0 && fraction < 0.005) return '<1%'
  return percent.format(fraction)
}

/** Signed change vs the previous period, or null when there is no baseline. */
export function formatDelta(current: number, previous: number | null | undefined): { text: string; direction: 'up' | 'down' | 'flat' } | null {
  if (previous === null || previous === undefined || previous <= 0) return null
  const change = (current - previous) / previous
  if (Math.abs(change) < 0.005) return { text: '0%', direction: 'flat' }
  return { text: `${change > 0 ? '+' : '−'}${percent.format(Math.abs(change))}`, direction: change > 0 ? 'up' : 'down' }
}

export function formatBucket(start: number, resolution: 'hour' | 'day'): string {
  const d = new Date(start)
  return resolution === 'hour'
    ? d.toLocaleTimeString(undefined, { hour: 'numeric' })
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function formatBucketLong(start: number, resolution: 'hour' | 'day'): string {
  const d = new Date(start)
  return resolution === 'hour'
    ? d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric' })
    : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}

export const USAGE_COST_LABEL = 'Estimated cost / API value'
export const USAGE_COST_EXPLANATION = 'API-key sessions: estimated spend. Subscription sessions: API-equivalent value, not an additional charge. History may include both. Amounts use reported costs where available, otherwise published API rates, and may differ from your bill.'
