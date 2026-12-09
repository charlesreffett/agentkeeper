import { describe, expect, it } from 'vitest'
import { paceOf } from './usagePace'

const HOUR = 3_600_000
const now = Date.UTC(2026, 11, 8, 12)
const fiveHour = (usedPercent: number, hoursLeft: number) => ({
  id: 'five_hour', label: '5-hour', usedPercent, windowMinutes: 300, resetsAt: now + hoursLeft * HOUR,
})

describe('paceOf', () => {
  it('treats a window whose reset has passed as reset, not still used', () => {
    expect(paceOf(fiveHour(90, -1), now)).toMatchObject({ used: 0, status: 'reset', severity: 'normal' })
  })

  it('is on pace when usage trails elapsed time', () => {
    // 2.5h of 5h elapsed, 30% used → 60% at reset.
    const p = paceOf(fiveHour(30, 2.5), now)
    expect(p.status).toBe('on')
    expect(p.elapsed).toBeCloseTo(0.5)
    expect(p.projected).toBeCloseTo(60)
    expect(p.limitAt).toBeNull()
  })

  it('projects when the limit is hit at the current rate', () => {
    // 1h of 5h elapsed, 40% used → 100% after 2.5h, i.e. 1.5h from now.
    const p = paceOf(fiveHour(40, 4), now)
    expect(p.status).toBe('over')
    expect(p.severity).toBe('warning')
    expect(p.limitAt).toBe(now + 1.5 * HOUR)
  })

  it('withholds projections early in a window', () => {
    expect(paceOf(fiveHour(5, 4.9), now).projected).toBeNull()
  })

  it('marks reached limits critical', () => {
    expect(paceOf(fiveHour(100, 1), now).severity).toBe('critical')
  })
})
