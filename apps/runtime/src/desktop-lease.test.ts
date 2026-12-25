import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DesktopLease } from './desktop-lease'

describe('DesktopLease', () => {
  const running = new Set<number>()
  const expired = vi.fn()
  const lease = (keepRunning: boolean) => new DesktopLease({ keepRunning, onExpired: expired, alive: (pid) => running.has(pid), pollMs: 100, reconnectMs: 5_000 })
  beforeEach(() => { vi.useFakeTimers(); running.clear(); running.add(10); expired.mockClear() })
  afterEach(() => { vi.useRealTimers() })

  it('ends with the desktop that started it unless it is kept', () => {
    lease(false).parentGone()
    expect(expired).toHaveBeenCalledOnce()
    expired.mockClear()
    lease(true).parentGone()
    vi.advanceTimersByTime(60_000)
    expect(expired).not.toHaveBeenCalled()
  })

  it('follows the setting while it runs', () => {
    const kept = lease(false)
    kept.renew('a', { keepRunning: true, pid: 10 })
    kept.connectionClosed('a')
    kept.parentGone()
    expect(expired).not.toHaveBeenCalled()
    const stopped = lease(true)
    stopped.renew('a', { keepRunning: false, pid: 10 })
    stopped.parentGone()
    expect(expired).toHaveBeenCalledOnce()
  })

  it('ends when a desktop that attached later dies', () => {
    const subject = lease(true)
    subject.parentGone()
    subject.renew('b', { keepRunning: false, pid: 10 })
    subject.connectionClosed('b')
    vi.advanceTimersByTime(1_000)
    expect(expired).not.toHaveBeenCalled()
    running.delete(10)
    vi.advanceTimersByTime(100)
    expect(expired).toHaveBeenCalledOnce()
  })

  it('waits for an attached desktop that only lost its connection', () => {
    const subject = lease(true)
    subject.parentGone()
    subject.renew('b', { keepRunning: false, pid: 10 })
    subject.connectionClosed('b')
    vi.advanceTimersByTime(3_000)
    subject.renew('c', { keepRunning: false, pid: 10 })
    subject.connectionClosed('b')
    vi.advanceTimersByTime(60_000)
    expect(expired).not.toHaveBeenCalled()
    subject.connectionClosed('c')
    vi.advanceTimersByTime(5_100)
    expect(expired).toHaveBeenCalledOnce()
  })

  it('ignores other clients', () => {
    const subject = lease(false)
    subject.connectionClosed('cli')
    vi.advanceTimersByTime(60_000)
    expect(expired).not.toHaveBeenCalled()
  })
})
