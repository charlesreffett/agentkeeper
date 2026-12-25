import { expect, it } from 'vitest'
import { nextOccurrence, parseCron } from './cron'

function occurrences(expression: string, zone: string, from: string, count: number): string[] {
  const found: string[] = []
  for (let after = Date.parse(from); found.length < count;) {
    after = nextOccurrence(expression, zone, after)!
    found.push(new Date(after).toISOString().slice(5, 16))
  }
  return found
}

const NEW_YORK = 'America/New_York'

it.each(['61 0 * * *', '* * * *', '* * * * * *', '*/0 * * * *', '5/10 * * * *', '10-5 * * * *', '*/61 * * * *', '0 0 31 2 *', '0 24 * * *', '0 0 0 * *', '0 9 * * MON', '@daily', '', '0 9 * * 8', '1, * * * *'])('rejects %j', (expression) => {
  expect(parseCron(expression)).toBeNull()
})

it('reads lists, ranges, steps, and both numbers for Sunday', () => {
  expect(occurrences('0,30 9-10 * * 1-5', NEW_YORK, '2026-06-05T14:00Z', 3)).toEqual(['06-05T14:30', '06-08T13:00', '06-08T13:30'])
  expect(occurrences('0 0 * * 7', 'UTC', '2026-06-01T00:00Z', 1)).toEqual(['06-07T00:00'])
  expect(occurrences('0 0 * * 0', 'UTC', '2026-06-01T00:00Z', 1)).toEqual(['06-07T00:00'])
  expect(occurrences('10-40/15 * * * *', 'UTC', '2026-06-01T00:00Z', 4)).toEqual(['06-01T00:10', '06-01T00:25', '06-01T00:40', '06-01T01:10'])
})

it('takes either day field when both are restricted', () => {
  expect(occurrences('0 0 13 * 5', 'UTC', '2026-06-01T00:00Z', 4)).toEqual(['06-05T00:00', '06-12T00:00', '06-13T00:00', '06-19T00:00'])
  expect(occurrences('0 0 31 2 1', 'UTC', '2026-02-01T00:00Z', 1)).toEqual(['02-02T00:00'])
})

it('is strictly after the start and no later than the limit', () => {
  const at = Date.parse('2026-06-01T13:00Z')
  expect(nextOccurrence('0 9 * * *', NEW_YORK, at - 1, at)).toBe(at)
  expect(nextOccurrence('0 9 * * *', NEW_YORK, at, at + 60_000)).toBeUndefined()
  expect(nextOccurrence('0 9 * * *', NEW_YORK, at - 120_000, at - 60_000)).toBeUndefined()
})

it('runs a skipped time once, right after the clocks go forward', () => {
  expect(occurrences('30 2 * * *', NEW_YORK, '2026-03-07T12:00Z', 2)).toEqual(['03-08T07:00', '03-09T06:30'])
  expect(occurrences('0,30 2,3 * * *', NEW_YORK, '2026-03-07T12:00Z', 3)).toEqual(['03-08T07:00', '03-08T07:30', '03-09T06:00'])
  expect(occurrences('15 2 * * *', 'Australia/Lord_Howe', '2026-10-03T00:00Z', 2)).toEqual(['10-03T15:30', '10-04T15:15'])
  expect(occurrences('30 * * * *', NEW_YORK, '2026-03-08T05:50Z', 3)).toEqual(['03-08T06:30', '03-08T07:30', '03-08T08:30'])
})

it('runs a repeated time once when the clocks go back, and hourly schedules every hour', () => {
  expect(occurrences('30 1 * * *', NEW_YORK, '2026-10-31T12:00Z', 2)).toEqual(['11-01T05:30', '11-02T06:30'])
  for (const from of ['2026-11-01T05:31Z', '2026-11-01T06:00Z', '2026-11-01T06:29Z', '2026-11-01T06:31Z']) {
    expect(occurrences('30 1 * * *', NEW_YORK, from, 1)).toEqual(['11-02T06:30'])
  }
  expect(occurrences('*/30 * * * *', NEW_YORK, '2026-11-01T04:59Z', 5)).toEqual(['11-01T05:00', '11-01T05:30', '11-01T06:00', '11-01T06:30', '11-01T07:00'])
  expect(occurrences('45 1 * * *', 'Australia/Lord_Howe', '2026-04-03T20:00Z', 2)).toEqual(['04-04T14:45', '04-05T15:15'])
})

it('never goes back in time or repeats, minute by minute through both changes', () => {
  for (const [from, expected] of [['2026-03-08T00:00Z', 1], ['2026-11-01T00:00Z', 1]] as const) {
    let fired = 0
    const start = Date.parse(from)
    for (let minute = 1; minute <= 24 * 60; minute++) {
      const now = start + minute * 60_000
      const at = nextOccurrence('30 1 * * *', NEW_YORK, now - 60_000, now)
      if (at === undefined) continue
      expect(at).toBe(now)
      fired++
    }
    expect(fired).toBe(expected)
  }
})

it('finds 29 February years ahead', () => {
  expect(new Date(nextOccurrence('0 0 29 2 *', 'Europe/Paris', Date.parse('2024-03-01T00:00Z'))!).toISOString()).toBe('2028-02-28T23:00:00.000Z')
})
