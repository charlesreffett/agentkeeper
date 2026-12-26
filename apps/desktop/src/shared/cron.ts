export const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
// Offsets and the moments they change are multiples of this in every current zone.
const STEP_MS = 15 * MINUTE_MS
/** The largest shift back that repeats local times. */
const MAX_REPEAT_MS = 3 * HOUR_MS
// Covers 29 February across a century that is not a leap year.
const HORIZON_MS = 8 * 366 * DAY_MS

interface Cron {
  minutes: Set<number>
  hours: Set<number>
  days: Set<number>
  months: Set<number>
  weekdays: Set<number>
  anyDay: boolean
  anyWeekday: boolean
}

function parseField(field: string, min: number, max: number): Set<number> | null {
  const values = new Set<number>()
  for (const part of field.split(',')) {
    const match = /^(?:\*|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/.exec(part)
    if (!match) return null
    const [, first, last, every] = match
    // `5/10` means different things in different crons.
    if (every !== undefined && first !== undefined && last === undefined) return null
    const from = first === undefined ? min : Number(first)
    const to = first === undefined ? max : Number(last ?? first)
    const step = Number(every ?? 1)
    if (from < min || to > max || from > to || step < 1 || step > max - min + 1) return null
    for (let value = from; value <= to; value += step) values.add(value)
  }
  return values
}

/** Five numeric fields, or null when they are not valid or name no real date. */
export function parseCron(expression: string): Cron | null {
  const fields = expression.trim().split(/\s+/)
  if (fields.length !== 5) return null
  const minutes = parseField(fields[0]!, 0, 59)
  const hours = parseField(fields[1]!, 0, 23)
  const days = parseField(fields[2]!, 1, 31)
  const months = parseField(fields[3]!, 1, 12)
  const weekdays = parseField(fields[4]!, 0, 7)
  if (!minutes || !hours || !days || !months || !weekdays) return null
  if (weekdays.has(7)) weekdays.add(0)
  const cron = { minutes, hours, days, months, weekdays, anyDay: fields[2]!.startsWith('*'), anyWeekday: fields[4]!.startsWith('*') }
  const possible = [...months].some((month) => [...days].some((day) => day <= new Date(Date.UTC(2024, month, 0)).getUTCDate()))
  return possible || (!cron.anyWeekday && !cron.anyDay) ? cron : null
}

const formatters = new Map<string, Intl.DateTimeFormat>()

/** Minutes are whole in every zone since 1972, so the offset is rounded to them. */
function offsetAt(time: number, timeZone: string): number {
  let format = formatters.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    })
    formatters.set(timeZone, format)
  }
  const part: Record<string, number> = {}
  for (const { type, value } of format.formatToParts(time)) part[type] = Number(value)
  const local = Date.UTC(part['year']!, part['month']! - 1, part['day'], part['hour'], part['minute'])
  return local - Math.floor(time / MINUTE_MS) * MINUTE_MS
}

/** The first match in [from, to), both local times written as if they were UTC. */
function firstLocal(cron: Cron, from: number, to: number): number | undefined {
  let time = from
  while (time < to) {
    const date = new Date(time)
    const day = cron.days.has(date.getUTCDate())
    const weekday = cron.weekdays.has(date.getUTCDay())
    // As in other crons: with both day fields restricted, either one is enough.
    const dayMatches = !cron.anyDay && !cron.anyWeekday ? day || weekday : day && weekday
    if (!cron.months.has(date.getUTCMonth() + 1) || !dayMatches) time = (Math.floor(time / DAY_MS) + 1) * DAY_MS
    else if (!cron.hours.has(date.getUTCHours())) time = (Math.floor(time / HOUR_MS) + 1) * HOUR_MS
    else if (!cron.minutes.has(date.getUTCMinutes())) time += MINUTE_MS
    else return time
  }
  return undefined
}

/**
 * The first occurrence after `after` and no later than `until`, in epoch ms.
 *
 * When clocks change, a schedule that names hours runs once a day as written:
 * a time that is skipped runs right after the gap, and one that comes twice runs
 * the first time. A schedule for every hour follows elapsed time instead.
 */
export function nextOccurrence(expression: string, timeZone: string, after: number, until = after + HORIZON_MS): number | undefined {
  const cron = parseCron(expression)
  if (!cron) return undefined
  const everyHour = cron.hours.size === 24
  const start = (Math.floor(after / MINUTE_MS) + 1) * MINUTE_MS
  const end = Math.floor(until / MINUTE_MS) * MINUTE_MS + MINUTE_MS
  for (let from = start; from < end;) {
    const offset = offsetAt(from, timeZone)
    const dayEnd = Math.min((Math.floor(from / DAY_MS) + 1) * DAY_MS, end)
    if (offsetAt(from - MAX_REPEAT_MS, timeZone) === offset && offsetAt(dayEnd, timeZone) === offset) {
      const local = firstLocal(cron, from + offset, dayEnd + offset)
      if (local !== undefined) return local - offset
      from = dayEnd
      continue
    }
    const stepEnd = Math.min((Math.floor(from / STEP_MS) + 1) * STEP_MS, end)
    const shift = offset - offsetAt(from - MINUTE_MS, timeZone)
    if (!everyHour && shift > 0 && firstLocal(cron, from + offset - shift, from + offset) !== undefined) return from
    const back = offsetAt(from - MAX_REPEAT_MS, timeZone) - offset
    const repeated = back > 0 && offsetAt(from - back, timeZone) === offset + back
    if (everyHour || !repeated) {
      const local = firstLocal(cron, from + offset, stepEnd + offset)
      if (local !== undefined) return local - offset
    }
    from = stepEnd
  }
  return undefined
}
