// Formatter construction is expensive relative to formatting, and the same
// handful of option sets is used across every list row.
const cache = new Map<string, unknown>()

function cached<T>(key: string, make: () => T): T {
  let hit = cache.get(key) as T | undefined
  if (!hit) {
    hit = make()
    cache.set(key, hit)
  }
  return hit
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY
const MONTH = 30 * DAY
const YEAR = 365 * DAY

export interface Formatters {
  locale: string
  number(value: number, options?: Intl.NumberFormatOptions): string
  /** Token counts and other large quantities: 1.2K, 3,4 млн. */
  compact(value: number, maximumFractionDigits?: number): string
  percent(value: number, maximumFractionDigits?: number): string
  /** Provider prices are USD; only the number layout follows the region. */
  currency(value: number, options?: Intl.NumberFormatOptions): string
  date(value: Date | number | string, options?: Intl.DateTimeFormatOptions): string
  time(value: Date | number | string, options?: Intl.DateTimeFormatOptions): string
  dateTime(value: Date | number | string, options?: Intl.DateTimeFormatOptions): string
  /** "just now", "5 minutes ago", "in 2 hours" relative to `now`. */
  relative(value: Date | number | string, now?: number, style?: Intl.RelativeTimeFormatStyle): string
  list(items: readonly string[], type?: Intl.ListFormatType): string
  /** Elapsed time such as "2h 5m"; `narrow` matches the compact UI. */
  duration(parts: { days?: number; hours?: number; minutes?: number; seconds?: number }, style?: 'long' | 'short' | 'narrow'): string
}

interface DurationFormatter {
  format(duration: { days?: number; hours?: number; minutes?: number; seconds?: number }): string
}

// TypeScript's ES2022 lib predates Intl.DurationFormat; Chromium and Node 24 ship it.
const DurationFormat = (Intl as unknown as { DurationFormat: new (locale: string, options: object) => DurationFormatter }).DurationFormat

function toDate(value: Date | number | string): Date {
  return value instanceof Date ? value : new Date(value)
}

function optionsKey(options: object | undefined): string {
  return options ? JSON.stringify(options) : ''
}

export function createFormatters(locale: string): Formatters {
  const numberFormat = (options?: Intl.NumberFormatOptions) =>
    cached(`n|${locale}|${optionsKey(options)}`, () => new Intl.NumberFormat(locale, options))
  const dateFormat = (options: Intl.DateTimeFormatOptions) =>
    cached(`d|${locale}|${optionsKey(options)}`, () => new Intl.DateTimeFormat(locale, options))

  return {
    locale,
    number: (value, options) => numberFormat(options).format(value),
    compact: (value, maximumFractionDigits = 1) =>
      numberFormat({ notation: 'compact', maximumFractionDigits }).format(value),
    percent: (value, maximumFractionDigits = 0) =>
      numberFormat({ style: 'percent', maximumFractionDigits }).format(value),
    currency: (value, options) =>
      numberFormat({ style: 'currency', currency: 'USD', ...options }).format(value),
    date: (value, options = { dateStyle: 'medium' }) => dateFormat(options).format(toDate(value)),
    time: (value, options = { timeStyle: 'short' }) => dateFormat(options).format(toDate(value)),
    dateTime: (value, options = { dateStyle: 'medium', timeStyle: 'short' }) => dateFormat(options).format(toDate(value)),
    relative: (value, now = Date.now(), style = 'long') => {
      const rtf = cached(`r|${locale}|${style}`, () => {
        const narrow = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style })
        // Russian and French narrow forms drop "ago" for a bare sign ("-5 мин");
        // their short forms keep it.
        return style === 'narrow' && /^[-−+]/.test(narrow.format(-5, 'minute'))
          ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' })
          : narrow
      })
      const diff = toDate(value).getTime() - now
      const abs = Math.abs(diff)
      if (abs < MINUTE) return rtf.format(0, 'second')
      if (abs < HOUR) return rtf.format(Math.trunc(diff / MINUTE), 'minute')
      if (abs < DAY) return rtf.format(Math.trunc(diff / HOUR), 'hour')
      if (abs < WEEK) return rtf.format(Math.trunc(diff / DAY), 'day')
      if (abs < MONTH) return rtf.format(Math.trunc(diff / WEEK), 'week')
      if (abs < YEAR) return rtf.format(Math.trunc(diff / MONTH), 'month')
      return rtf.format(Math.trunc(diff / YEAR), 'year')
    },
    list: (items, type = 'conjunction') =>
      cached(`l|${locale}|${type}`, () => new Intl.ListFormat(locale, { type })).format(items),
    duration: (parts, style = 'narrow') =>
      cached(`du|${locale}|${style}`, () => new DurationFormat(locale, { style })).format(parts),
  }
}
