import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../shared/ipc-contract'
import { RUNTIME_CHANNEL_KEYS } from '../../shared/runtime-protocol'
import type { RuntimeTopic } from '../runtime/events'
import { countUse, msSinceUse, noteUse, noteUseOfEvent } from './last-use'
import { runtimeActivity } from './runtime-activity'

const live = vi.hoisted(() => ({ sessions: [] as string[], terminals: [] as string[], task: false, workflow: false }))
vi.mock('../agent', () => ({ workingSessions: () => new Set(live.sessions) }))
vi.mock('../project-actions', () => ({ hasRunningTask: () => live.task }))
vi.mock('../session-terminal', () => ({ terminalOwners: () => live.terminals.map((sessionId) => ({ sessionId })) }))
vi.mock('../workflows/runtime', () => ({ workflowEngine: { isRunning: () => live.workflow } }))

let now = 0
beforeEach(() => {
  Object.assign(live, { sessions: [], terminals: [], task: false, workflow: false })
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  noteUse()
  now += 60_000
})

describe('runtime activity', () => {
  it('is the time since the last use', () => {
    expect(runtimeActivity()).toEqual({ activeSessions: 0, idleForMs: 60_000 })
  })

  it.each([
    [{ sessions: ['a', 'b'], terminals: ['b', 'c'] }, 3],
    [{ task: true }, 0],
    [{ workflow: true }, 0],
  ])('is never idle with %o', (state, activeSessions) => {
    Object.assign(live, state)
    expect(runtimeActivity()).toEqual({ activeSessions, idleForMs: 0 })
  })

  it.each<[RuntimeTopic, boolean]>([
    ['session.event', true], ['terminal.data', true], ['projectActions.output', true], ['approvals.changed', true],
    ['usage.limits', false], ['models.changed', false], ['harnessUpdates.state', false], ['environments.changed', false], ['settings.changed', false], ['plugin.ui', false],
  ])('event %s counts: %s', (topic, counts) => {
    noteUseOfEvent({ topic })
    expect(msSinceUse()).toBe(counts ? 0 : 60_000)
  })

  it('counts what a person asks for, not what a window fetches by itself', async () => {
    const handlers = new Map<string, (...args: never[]) => unknown>(RUNTIME_CHANNEL_KEYS.map((key) => [IPC_CHANNELS[key], (value: number) => value + 1]))
    countUse(handlers)
    const call = (key: (typeof RUNTIME_CHANNEL_KEYS)[number]) => (handlers.get(IPC_CHANNELS[key]) as (value: number) => unknown)(1)
    for (const key of ['sessionsListPersisted', 'sessionsGetByLocalId', 'sessionsRead', 'projectsList', 'approvalsList', 'gitGetStatus', 'fsReadFile', 'diffsTurns', 'terminalAttach', 'terminalResize', 'statsUpsert', 'usageGetLimits', 'workflowsInspect', 'environmentsList'] as const) {
      expect(call(key)).toBe(2)
      expect(msSinceUse(), key).toBe(60_000)
    }
    for (const key of ['sessionInput', 'approvalsDecide', 'gitCommit', 'terminalSendInput', 'projectActionsRun'] as const) {
      now += 1_000
      expect(call(key)).toBe(2)
      expect(msSinceUse(), key).toBe(0)
    }
  })
})
