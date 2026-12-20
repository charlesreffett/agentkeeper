import { afterEach, expect, it, vi } from 'vitest'
import { LeadResultScheduler, pendingLeadResults } from './lead-result-scheduler'

afterEach(() => vi.useRealTimers())

it('coalesces four worker results into one wakeup', async () => {
  vi.useFakeTimers()
  const dispatch = vi.fn(async () => {})
  const scheduler = new LeadResultScheduler(dispatch)
  for (let i = 0; i < 4; i++) scheduler.schedule('lead')
  await vi.runAllTimersAsync()
  expect(dispatch).toHaveBeenCalledTimes(1)
})

it('gives user input priority and invalidates a prepared continuation', async () => {
  vi.useFakeTimers()
  let finish!: () => void
  const delivered: string[] = []
  const scheduler = new LeadResultScheduler(async (id, current) => {
    await new Promise<void>(resolve => { finish = resolve })
    if (current()) delivered.push(id)
  })
  scheduler.schedule('lead')
  await vi.advanceTimersByTimeAsync(50)
  scheduler.userActivity('lead')
  finish()
  await vi.runAllTimersAsync()
  expect(delivered).toEqual([])
  scheduler.schedule('lead')
  scheduler.userActivity('lead')
  await vi.runAllTimersAsync()
  expect(delivered).toEqual([])
})

it('retains a result arriving during dispatch without concurrent lead wakeups', async () => {
  vi.useFakeTimers()
  let finish!: () => void
  const dispatch = vi.fn(async () => { await new Promise<void>(resolve => { finish = resolve }) })
  const scheduler = new LeadResultScheduler(dispatch)
  scheduler.schedule('lead')
  await vi.advanceTimersByTimeAsync(50)
  scheduler.schedule('lead')
  expect(dispatch).toHaveBeenCalledTimes(1)
  finish()
  await vi.advanceTimersByTimeAsync(50)
  expect(dispatch).toHaveBeenCalledTimes(2)
  finish()
  await vi.runAllTimersAsync()
})

it('does not continue for progress, collected results, stopped work, or uncertain dispatched work', () => {
  const row = { id: 'a', workerSessionId: 'worker', result: 'evidence', delivery: 'pending', status: 'completed' }
  expect(pendingLeadResults([
    row, { ...row, id: 'b', status: 'running' }, { ...row, id: 'c', delivery: 'collected' },
    { ...row, id: 'd', delivery: 'suppressed' }, { ...row, id: 'e', delivery: 'dispatched' },
    { ...row, id: 'f', status: 'blocked' },
  ]).map(entry => entry.id)).toEqual(['a', 'f'])
})
