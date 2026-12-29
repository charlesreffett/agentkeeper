import { expect, it, vi } from 'vitest'
import { PROVIDER_EVENTS } from '../../shared/workflow'

const mocks = vi.hoisted(() => ({ enqueue: vi.fn(), merged: vi.fn(), changed: vi.fn() }))
vi.mock('../workflows/runtime', () => ({ workflowDispatcher: { enqueue: mocks.enqueue } }))
vi.mock('../task-cleanup', () => ({ onPullRequestMerged: mocks.merged, onWorkItemStatusChanged: mocks.changed }))
import { providerEvent } from './provider-events'

it('hands every provider event to workflows, and only a merge or a work item to task cleanup', async () => {
  for (const event of PROVIDER_EVENTS) await providerEvent(event, { of: event })
  expect(mocks.enqueue.mock.calls.map(([delivery]) => delivery.event)).toEqual([...PROVIDER_EVENTS])
  expect(PROVIDER_EVENTS).toEqual(expect.arrayContaining(['pullRequest.opened', 'pullRequest.checksFailed', 'pullRequest.reviewReceived', 'pullRequest.changesRequested']))
  expect(mocks.merged.mock.calls).toEqual([[{ of: 'pullRequest.merged' }]])
  expect(mocks.changed.mock.calls).toEqual([[{ of: 'workItem.statusChanged' }]])
})
