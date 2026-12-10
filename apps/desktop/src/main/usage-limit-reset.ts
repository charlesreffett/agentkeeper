import type { HarnessLimitSnapshot } from '@agentkeeper/core'

export interface LimitReset {
  resetsAt: number
  windowLabel: string | null
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

const UNIT_MS: Record<string, number> = {
  d: 86_400_000,
  h: 3_600_000,
  m: 60_000,
  s: 1_000,
}

function unitMs(unit: string): number | undefined {
  const u = unit.toLowerCase()
  if (u.startsWith('d')) return UNIT_MS['d']
  if (u.startsWith('h')) return UNIT_MS['h']
  if (u.startsWith('m')) return UNIT_MS['m']
  if (u.startsWith('s')) return UNIT_MS['s']
  return undefined
}

// Covers the phrasings Claude Code and Codex print when a plan limit blocks a
// turn: "|1734567890" (legacy Claude), "try again in 2 hours 5 minutes",
// "try again at Dec 14th, 2026 3:12 PM", "resets 3pm (America/Los_Angeles)".
// A trailing IANA zone is ignored — both CLIs format in the machine's zone.
export function parseResetFromMessage(message: string, now = Date.now()): number | null {
  const epoch = /\|(\d{10})\b/.exec(message)
  if (epoch) return Number(epoch[1]) * 1000

  const relative = /\bin\s+((?:\d+\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b[\s,]*(?:and\s+)?)+)/i.exec(message)
  if (relative) {
    let total = 0
    for (const part of relative[1]!.matchAll(/(\d+)\s*([a-z]+)/gi)) {
      const ms = unitMs(part[2]!)
      if (ms) total += Number(part[1]) * ms
    }
    if (total > 0) return now + total
  }

  const absolute = new RegExp(
    String.raw`\b(?:at|resets?(?:\s+at)?)\s+` +
    String.raw`(?:(${MONTHS.join('|')})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(?:(\d{4}),?\s*)?(?:at\s+)?)?` +
    String.raw`(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?(?![a-z])`,
    'i',
  ).exec(message) ?? new RegExp(
    String.raw`\b(?:at|resets?(?:\s+at)?)\s+(?:(${MONTHS.join('|')})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(?:(\d{4}),?\s*)?(?:at\s+)?)?(\d{1,2}):(\d{2})()\b`,
    'i',
  ).exec(message)
  if (!absolute) return null

  const [, monthName, day, year, hourRaw, minuteRaw, meridiem] = absolute
  let hour = Number(hourRaw)
  const minute = minuteRaw ? Number(minuteRaw) : 0
  if (hour > 23 || minute > 59) return null
  if (meridiem) {
    if (hour < 1 || hour > 12) return null
    hour = (hour % 12) + (meridiem.toLowerCase() === 'p' ? 12 : 0)
  }

  const base = new Date(now)
  const target = new Date(base)
  target.setSeconds(0, 0)
  target.setHours(hour, minute)
  if (monthName) {
    target.setMonth(MONTHS.indexOf(monthName.toLowerCase().slice(0, 3)), Number(day))
    if (year) target.setFullYear(Number(year))
    else if (target.getTime() <= now) target.setFullYear(target.getFullYear() + 1)
  } else if (target.getTime() <= now) {
    target.setDate(target.getDate() + 1)
  }
  return target.getTime()
}

/** When the harness names no time, the last limits reading still knows which
 *  windows are exhausted. Every exhausted window must reset before a turn can
 *  run, so the latest of their reset times is the earliest useful retry. */
export function resetFromSnapshot(snapshot: HarnessLimitSnapshot | null | undefined, now = Date.now()): LimitReset | null {
  if (!snapshot?.available) return null
  let best: LimitReset | null = null
  for (const w of snapshot.windows) {
    if (w.usedPercent < 100 || w.resetsAt === null || w.resetsAt <= now) continue
    if (!best || w.resetsAt > best.resetsAt) best = { resetsAt: w.resetsAt, windowLabel: w.label }
  }
  return best
}

export function resolveLimitReset(sources: {
  /** From a streamed `rate_limit_event` with status `rejected`. */
  event?: LimitReset | null
  message: string
  snapshot?: HarnessLimitSnapshot | null
}, now = Date.now()): LimitReset | null {
  if (sources.event && sources.event.resetsAt > now) return sources.event
  const parsed = parseResetFromMessage(sources.message, now)
  if (parsed !== null && parsed > now) {
    // Messages round to the minute; borrow the snapshot's label only when it
    // is clearly describing the same reset.
    const fromSnapshot = resetFromSnapshot(sources.snapshot, now)
    const sameReset = fromSnapshot && Math.abs(fromSnapshot.resetsAt - parsed) <= 5 * 60_000
    return { resetsAt: parsed, windowLabel: sameReset ? fromSnapshot.windowLabel : null }
  }
  return resetFromSnapshot(sources.snapshot, now)
}
