import { describe, expect, it } from 'vitest'
import { parseResetFromMessage, resetFromSnapshot, resolveLimitReset } from './usage-limit-reset'

// Local-time anchor so clock-of-day parsing is deterministic in any TZ.
const NOW = new Date(2026, 11, 10, 14, 0, 0).getTime()
const at = (month: number, day: number, hour: number, minute = 0, year = 2026) =>
  new Date(year, month, day, hour, minute, 0, 0).getTime()

describe('parseResetFromMessage', () => {
  it.each([
    ['Claude AI usage limit reached|1765400000', 1_765_400_000_000],
    ["You've hit your usage limit. Upgrade to Pro or try again at 3:12 PM.", at(11, 10, 15, 12)],
    ["You've hit your limit · resets 5pm (America/Los_Angeles)", at(11, 10, 17)],
    ['5-hour limit reached ∙ resets 9am', at(11, 11, 9)],
    ['Usage limit reached. Try again at 16:30', at(11, 10, 16, 30)],
    ["You've hit your usage limit. Try again at Dec 14th, 2026 3:12 PM.", at(11, 14, 15, 12)],
    ['Weekly limit reached · resets Jan 2, 10am', at(0, 2, 10, 0, 2027)],
    ["You've hit your usage limit. Try again in 2 hours 5 minutes.", NOW + 125 * 60_000],
    ['Try again in 3 days, 4 hours and 10 minutes', NOW + ((3 * 24 + 4) * 60 + 10) * 60_000],
    ['retry in 45m', NOW + 45 * 60_000],
  ])('%s', (message, expected) => {
    expect(parseResetFromMessage(message, NOW)).toBe(expected)
  })

  it.each([
    "You've hit your usage limit.",
    'Usage limit reached at 13 PM',
    'insufficient_quota',
  ])('returns null without a usable time: %s', (message) => {
    expect(parseResetFromMessage(message, NOW)).toBeNull()
  })
})

describe('resetFromSnapshot', () => {
  const snapshot = (windows: Array<{ label: string; usedPercent: number; resetsAt: number | null }>) => ({
    available: true,
    windows: windows.map((w, i) => ({ id: `w${i}`, windowMinutes: 300, ...w })),
    capturedAt: NOW,
  })

  it('waits for the latest exhausted window', () => {
    const s = snapshot([
      { label: '5-hour', usedPercent: 100, resetsAt: NOW + 60_000 },
      { label: 'Weekly', usedPercent: 100, resetsAt: NOW + 86_400_000 },
      { label: 'Weekly · Opus', usedPercent: 40, resetsAt: NOW + 2 * 86_400_000 },
    ])
    expect(resetFromSnapshot(s, NOW)).toEqual({ resetsAt: NOW + 86_400_000, windowLabel: 'Weekly' })
  })

  it('ignores stale and unknown resets', () => {
    const s = snapshot([
      { label: '5-hour', usedPercent: 100, resetsAt: NOW - 1 },
      { label: 'Weekly', usedPercent: 100, resetsAt: null },
    ])
    expect(resetFromSnapshot(s, NOW)).toBeNull()
    expect(resetFromSnapshot(null, NOW)).toBeNull()
  })
})

describe('resolveLimitReset', () => {
  const snapshot = {
    available: true,
    windows: [{ id: 'five_hour', label: '5-hour', usedPercent: 100, windowMinutes: 300, resetsAt: at(11, 10, 15, 12) + 30_000 }],
    capturedAt: NOW,
  }

  it('prefers the streamed rejection', () => {
    const event = { resetsAt: NOW + 1000, windowLabel: 'Weekly' }
    expect(resolveLimitReset({ event, message: 'try again at 3:12 PM', snapshot }, NOW)).toEqual(event)
  })

  it('labels a parsed time from a matching snapshot window', () => {
    expect(resolveLimitReset({ message: 'try again at 3:12 PM', snapshot }, NOW))
      .toEqual({ resetsAt: at(11, 10, 15, 12), windowLabel: '5-hour' })
  })

  it('falls back to the snapshot, then to unknown', () => {
    expect(resolveLimitReset({ message: 'usage limit', snapshot }, NOW)?.windowLabel).toBe('5-hour')
    expect(resolveLimitReset({ message: 'usage limit' }, NOW)).toBeNull()
  })

  it('discards a stale streamed reset', () => {
    expect(resolveLimitReset({ event: { resetsAt: NOW - 1, windowLabel: null }, message: 'usage limit' }, NOW)).toBeNull()
  })
})
