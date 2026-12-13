import { formatters, t } from '@/i18n'

const MINUTE = 60 * 1000
const WEEK = 7 * 24 * 60 * MINUTE

export function formatRelativeTime(ms: number, now = Date.now()): string {
  const diff = now - ms
  if (diff < MINUTE) return t('common.time.justNow')
  if (diff < WEEK) return formatters.value.relative(ms, now, 'narrow')
  return formatters.value.date(ms, { year: 'numeric', month: 'numeric', day: 'numeric' })
}

export function formatTimestamp(ts: string): string {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ts
  return formatters.value.time(d, { hour: '2-digit', minute: '2-digit' })
}

/** Session-scale USD: sub-cent spend keeps four decimals so it doesn't read as zero. */
export function formatCost(usd: number): string {
  const digits = usd !== 0 && usd < 0.01 ? 4 : 2
  return formatters.value.currency(usd, { minimumFractionDigits: digits, maximumFractionDigits: digits })
}
