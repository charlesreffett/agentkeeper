import { formatters } from '@/i18n'

export function formatUsd(value: number): string {
  const f = formatters.value
  if (value > 0 && value < 0.01) return `<${f.currency(0.01)}`
  return value >= 10_000
    ? f.currency(value, { maximumFractionDigits: 0 })
    : f.currency(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function formatTokens(value: number): string {
  return formatters.value.compact(value)
}

export function formatPercent(fraction: number): string {
  // A real but tiny share must not read as nothing.
  if (fraction > 0 && fraction < 0.005) return `<${formatters.value.percent(0.01)}`
  return formatters.value.percent(fraction)
}

/** Signed change vs the previous period, or null when there is no baseline. */
export function formatDelta(current: number, previous: number | null | undefined): { text: string; direction: 'up' | 'down' | 'flat' } | null {
  if (previous === null || previous === undefined || previous <= 0) return null
  const change = (current - previous) / previous
  if (Math.abs(change) < 0.005) return { text: formatters.value.percent(0), direction: 'flat' }
  return {
    text: formatters.value.number(change, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'always' }),
    direction: change > 0 ? 'up' : 'down',
  }
}

export function formatBucket(start: number, resolution: 'hour' | 'day'): string {
  return resolution === 'hour'
    ? formatters.value.time(start, { hour: 'numeric' })
    : formatters.value.date(start, { month: 'short', day: 'numeric' })
}

export function formatBucketLong(start: number, resolution: 'hour' | 'day'): string {
  return resolution === 'hour'
    ? formatters.value.dateTime(start, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric' })
    : formatters.value.date(start, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}
