import { expect, it } from 'vitest'
import type { AssignmentActivity } from '@shared/ipc-contract'
import { assignmentActivitySummary } from './assignmentActivity'

const row = (patch: Partial<AssignmentActivity>): AssignmentActivity => ({
  id: 'one', workerSessionId: 'worker', status: 'completed', delivery: 'pending',
  result: 'Evidence', createdAt: 1, ...patch,
})

it('keeps approval attention visible while another worker runs and results await collection', () => {
  expect(assignmentActivitySummary([
    row({}),
    row({ id: 'two', workerSessionId: 'busy', status: 'running' }),
    row({ id: 'three', workerSessionId: 'approval', status: 'running' }),
  ], new Set(['approval']))).toEqual({ running: 1, attention: 1, results: 1 })
})

it('counts uncollected results independently of a follow-up on the same worker', () => {
  expect(assignmentActivitySummary([
    row({}),
    row({ id: 'two', status: 'running', createdAt: 2 }),
    row({ id: 'three', workerSessionId: 'collected', delivery: 'collected' }),
    row({ id: 'four', workerSessionId: 'dispatched', delivery: 'dispatched' }),
  ], new Set())).toEqual({ running: 1, attention: 0, results: 1 })
})

it('distinguishes uncertain outcomes from success and clears old attention on a follow-up', () => {
  expect(assignmentActivitySummary([
    row({ status: 'failed' }),
    row({ id: 'two', status: 'running', createdAt: 2 }),
    row({ id: 'three', workerSessionId: 'uncertain', status: 'interrupted' }),
    row({ id: 'four', workerSessionId: 'blocked', status: 'blocked' }),
  ], new Set(['blocked']))).toEqual({ running: 1, attention: 2, results: 0 })
})
