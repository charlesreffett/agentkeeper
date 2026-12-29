import { beforeEach, expect, it, vi } from 'vitest'
import { isWorking, runtimeWork } from './work'

const live = vi.hoisted(() => ({ turn: false, sessions: 0, task: false, runs: 0, workflow: false, workflows: 0, operations: 0, terminals: 0 }))
vi.mock('../agent', () => ({ hasActiveTurn: () => live.turn, workingSessionCount: () => live.sessions }))
vi.mock('../environments', () => ({ activeOperations: () => live.operations }))
vi.mock('../project-actions', () => ({ hasRunningTask: () => live.task, liveRunCount: () => live.runs }))
vi.mock('../terminal', () => ({ terminalCount: () => live.terminals }))
vi.mock('../workflows/runtime', () => ({ workflowEngine: { isWorking: () => live.workflow, get activeCount() { return live.workflows } } }))

beforeEach(() => { Object.assign(live, { turn: false, sessions: 0, task: false, runs: 0, workflow: false, workflows: 0, operations: 0, terminals: 0 }) })

it.each([[{ turn: true }], [{ task: true }], [{ workflow: true }], [{ operations: 1 }]])('%o is worth staying awake for', (state) => {
  expect(isWorking()).toBe(false)
  Object.assign(live, state)
  expect(isWorking()).toBe(true)
})

it('a terminal, a server, a waiting session, and a waiting workflow are cut off by a restart, but may sleep', () => {
  Object.assign(live, { sessions: 1, runs: 1, workflows: 1, terminals: 2 })
  expect(runtimeWork()).toEqual({ sessions: 1, tasks: 4 })
  expect(isWorking()).toBe(false)
})
