import { afterEach, expect, it, vi } from 'vitest'
import { sessionNames } from './session-names'

const { runPrompt, ceiling } = vi.hoisted(() => ({ runPrompt: vi.fn(), ceiling: vi.fn() }))
vi.mock('./access-ceiling', () => ({ accessCeiling: ceiling }))
vi.mock('./models', () => ({ getDefaultModel: async () => 'default' }))
vi.mock('./harness/index', () => ({ getHarness: () => ({ runPrompt }) }))

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

const task = "Let's update the mobile app so that we can save drafts"

it('gets both names in one call and normalizes the branch segment', async () => {
  runPrompt.mockResolvedValue(JSON.stringify({ title: 'Plan Mobile Session Persistence', slug: '../Plan Mobile/Session Persistence' }))
  expect(await sessionNames(task)).toEqual({
    title: 'Plan Mobile Session Persistence',
    branchRequest: 'agentkeeper/mobile-session-persistence',
  })
  expect(runPrompt).toHaveBeenCalledTimes(1)
})

it('uses local keywords on malformed output', async () => {
  runPrompt.mockResolvedValue('invalid')
  expect(await sessionNames(task)).toEqual({ title: 'Mobile app save drafts', branchRequest: 'agentkeeper/mobile-app-save-drafts' })
})

it('skips the full-access harness for limited callers', async () => {
  ceiling.mockReturnValue('limited')
  expect((await sessionNames('...')).branchRequest).toBe('agentkeeper/new-session')
  expect(runPrompt).not.toHaveBeenCalled()
})

it('aborts slow naming and returns a stable local name', async () => {
  vi.useFakeTimers()
  runPrompt.mockReturnValue(new Promise(() => {}))
  const names = sessionNames(task)
  await vi.advanceTimersByTimeAsync(5000)
  expect((await names).branchRequest).toBe('agentkeeper/mobile-app-save-drafts')
  expect(runPrompt.mock.calls[0]![1].abortController.signal.aborted).toBe(true)
})
