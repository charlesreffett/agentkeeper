import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALERT_SETTLE_MS, createSessionAlerts, type AlertSession } from './sessionAlerts'

const ID = 'local~s'
let session: AlertSession | null
let listed: string[]
let deliver: ReturnType<typeof vi.fn>
let listApprovals: ReturnType<typeof vi.fn>
let alerts: ReturnType<typeof createSessionAlerts>

beforeEach(() => {
  vi.useFakeTimers()
  session = { status: 'running', limited: false, agency: false, lastUserMessageAt: 1 }
  listed = []
  deliver = vi.fn()
  listApprovals = vi.fn(async () => listed)
  alerts = createSessionAlerts({ session: () => session, listApprovals: listApprovals as never, deliver: deliver as never })
})
afterEach(() => { vi.useRealTimers() })

const settle = () => vi.advanceTimersByTimeAsync(ALERT_SETTLE_MS)
const reasons = () => deliver.mock.calls.map(([, reason]) => reason)
function change(status: AlertSession['status'], kind: 'finished' | 'failed' | 'blocked') {
  session!.status = status
  alerts.status(ID, kind)
}
function ask(id: string) {
  listed.push(id)
  alerts.approval(ID, id, true)
}

describe('reason', () => {
  it('names a finished and a failed session', async () => {
    change('idle', 'finished')
    await settle()
    change('error', 'failed')
    await settle()
    expect(reasons()).toEqual(['finished', 'failed'])
  })

  it('names the usage limit that arrives after its error', async () => {
    change('error', 'failed')
    session!.limited = true
    await settle()
    expect(reasons()).toEqual(['limit'])
  })

  it('says nothing when the session went on by itself', async () => {
    change('idle', 'finished')
    session!.status = 'running'
    await settle()
    expect(reasons()).toEqual([])
  })

  it('does not call agents waiting for each other a question', async () => {
    session!.agency = true
    change('blocked', 'blocked')
    await settle()
    expect(reasons()).toEqual([])
  })

  it.each(['approval first', 'blocked first'])('reports an approval once: %s', async (order) => {
    if (order === 'approval first') ask('a')
    change('blocked', 'blocked')
    if (order !== 'approval first') ask('a')
    await settle()
    change('blocked', 'blocked')
    alerts.question(ID, 'tool')
    await settle()
    expect(reasons()).toEqual(['approval'])
  })

  it('finds an approval this window got no event for', async () => {
    listed = ['a']
    change('blocked', 'blocked')
    await settle()
    expect(reasons()).toEqual(['approval'])
  })

  it('looks again when an approval arrives while it is asking', async () => {
    listApprovals.mockImplementationOnce(async () => { ask('a'); return [] })
    change('blocked', 'blocked')
    await settle()
    await settle()
    expect(reasons()).toEqual(['approval'])
  })

  it('uses what it knows when the runtime does not answer', async () => {
    listApprovals.mockRejectedValue(new Error('offline'))
    ask('a')
    change('blocked', 'blocked')
    await settle()
    expect(reasons()).toEqual(['approval'])
  })

  it('skips an approval that was answered at once, and reports the next one', async () => {
    alerts.approval(ID, 'a', true)
    alerts.approval(ID, 'a', false)
    await settle()
    expect(reasons()).toEqual([])
    ask('b')
    await settle()
    expect(reasons()).toEqual(['approval'])
  })
})

describe('one alert per event', () => {
  it('reports a question once, however its messages are spread out', async () => {
    session!.status = 'blocked'
    alerts.question(ID, 'tool')
    await settle()
    change('blocked', 'blocked')
    alerts.question(ID, 'tool')
    await settle()
    expect(reasons()).toEqual(['question'])
  })

  it('reports the next question, and one asked after a reply', async () => {
    alerts.question(ID, 'one')
    await settle()
    alerts.question(ID, 'two')
    await settle()
    session!.lastUserMessageAt = 2
    change('blocked', 'blocked')
    await settle()
    expect(reasons()).toEqual(['question', 'question', 'question'])
  })

  it('forgets a dismissed session', async () => {
    change('idle', 'finished')
    alerts.forget(ID)
    await settle()
    expect(reasons()).toEqual([])
  })
})
