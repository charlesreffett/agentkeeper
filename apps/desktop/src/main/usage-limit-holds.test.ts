import { afterEach, describe, expect, it, vi } from 'vitest'
import { RESET_GRACE_MS, UNKNOWN_RESET_RETRY_MS, UsageLimitHolds } from './usage-limit-holds'

function setup() {
  let now = 1_000_000
  const resume = vi.fn(async () => {})
  const publish = vi.fn()
  const holds = new UsageLimitHolds<string>({ resume, publish, now: () => now })
  return { holds, resume, publish, advance: (ms: number) => { now += ms }, at: () => now }
}

const base = { sessionId: 's1', agentLocalId: 'a1', windowLabel: '5-hour', payload: 'replay' }

describe('UsageLimitHolds', () => {
  let current: UsageLimitHolds<string> | null = null
  afterEach(() => current?.dispose())

  it('holds without auto-continuing until the user opts in', () => {
    const t = setup(); current = t.holds
    const info = t.holds.hold({ ...base, resetsAt: t.at() + 60_000 })
    expect(info).toMatchObject({ autoContinue: false, nextAttemptAt: null })
    t.advance(10 * 60_000)
    t.holds.tick()
    expect(t.resume).not.toHaveBeenCalled()
  })

  it('resumes after the reset plus grace once enabled', () => {
    const t = setup(); current = t.holds
    const resetsAt = t.at() + 60_000
    t.holds.hold({ ...base, resetsAt })
    expect(t.holds.setAutoContinue('a1', true)?.nextAttemptAt).toBe(resetsAt + RESET_GRACE_MS)
    t.advance(60_000)
    t.holds.tick()
    expect(t.resume).not.toHaveBeenCalled()
    t.advance(RESET_GRACE_MS)
    t.holds.tick()
    expect(t.resume).toHaveBeenCalledWith('a1', 'replay')
    expect(t.holds.get('a1')).toBeNull()
    expect(t.publish).toHaveBeenLastCalledWith(expect.objectContaining({ agentLocalId: 'a1' }), null)
  })

  it('probes periodically when the reset time is unknown', () => {
    const t = setup(); current = t.holds
    t.holds.hold({ ...base, resetsAt: null })
    expect(t.holds.setAutoContinue('a1', true)?.nextAttemptAt).toBe(t.at() + UNKNOWN_RESET_RETRY_MS)
  })

  it('keeps auto-continue on when the retry hits the limit again', () => {
    const t = setup(); current = t.holds
    t.holds.hold({ ...base, resetsAt: t.at() })
    t.holds.setAutoContinue('a1', true)
    t.advance(RESET_GRACE_MS)
    t.holds.tick()
    expect(t.holds.hold({ ...base, resetsAt: null }).autoContinue).toBe(true)
  })

  it('asks again after a normal turn', () => {
    const t = setup(); current = t.holds
    t.holds.hold({ ...base, resetsAt: t.at() })
    t.holds.setAutoContinue('a1', true)
    t.advance(RESET_GRACE_MS)
    t.holds.tick()
    t.holds.settled('a1')
    expect(t.holds.hold({ ...base, resetsAt: null }).autoContinue).toBe(false)
  })

  it('releases every agent of a session', () => {
    const t = setup(); current = t.holds
    t.holds.hold({ ...base, resetsAt: null })
    t.holds.hold({ ...base, agentLocalId: 'a2', resetsAt: null })
    t.holds.release('s1')
    expect(t.holds.list()).toEqual([])
  })

  it('does not resurrect a stopped or deleted session after an in-flight failure', async () => {
    const t = setup(); current = t.holds
    t.holds.hold({ ...base, resetsAt: null })
    t.resume.mockRejectedValueOnce(new Error('stopped'))
    const attempt = t.holds.continueNow('a1')
    t.holds.release('s1')
    await expect(attempt).rejects.toThrow('stopped')
    expect(t.holds.list()).toEqual([])
  })

  it('restores a failed retry without rearming the timer or losing the payload', async () => {
    const t = setup(); current = t.holds
    t.holds.hold({ ...base, resetsAt: null })
    t.holds.setAutoContinue('a1', true)
    t.resume.mockRejectedValueOnce(new Error('spawn failed'))
    await expect(t.holds.continueNow('a1')).rejects.toThrow('spawn failed')
    expect(t.holds.get('a1')).toMatchObject({ autoContinue: false, nextAttemptAt: null })
    await t.holds.continueNow('a1')
    expect(t.resume).toHaveBeenLastCalledWith('a1', 'replay')
    expect(t.holds.list()).toEqual([])
  })

  it('continues immediately on demand', async () => {
    const t = setup(); current = t.holds
    t.holds.hold({ ...base, resetsAt: t.at() + 3_600_000 })
    await t.holds.continueNow('a1')
    expect(t.resume).toHaveBeenCalledWith('a1', 'replay')
    await expect(t.holds.continueNow('a1')).rejects.toThrow()
  })
})
