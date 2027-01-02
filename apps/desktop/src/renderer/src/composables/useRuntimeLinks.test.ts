import { expect, it, vi } from 'vitest'
import { removeLink } from './useRuntimeLinks'

function caller(revocationUnconfirmed = false) {
  const call = vi.fn(async () => ({ state: {} as never, revocationUnconfirmed }))
  return { call, calls: () => call.mock.calls as unknown[][] }
}

it('ends access on the receiver before it forgets the sender\'s record', async () => {
  const { call, calls } = caller()
  expect(await removeLink({ id: 'x', outbound: 'a', inbound: 'b' }, call)).toBe(true)
  expect(calls()).toEqual([['forget', 'b', 'x'], ['forget', 'a', 'x']])
})

it('keeps the sender\'s record when nobody confirmed the revoke', async () => {
  const { call, calls } = caller(true)
  expect(await removeLink({ id: 'x', outbound: 'a' }, call)).toBe(false)
  expect(calls()).toEqual([['revoke', 'a', 'x']])
})

it('leaves the sender\'s record when the receiver cannot be changed', async () => {
  const call = vi.fn().mockRejectedValue(new Error('down'))
  await expect(removeLink({ id: 'x', outbound: 'a', inbound: 'b' }, call)).rejects.toThrow('down')
  expect(call).toHaveBeenCalledTimes(1)
})
