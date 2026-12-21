import { describe, expect, it, vi } from 'vitest'
import type { WorkflowStepContext } from './engine'
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
const mocks = vi.hoisted(() => ({ dispatch: vi.fn(), assignment: vi.fn(), interrupt: vi.fn() }))
vi.mock('../orchestrator', () => ({ dispatchSessionAssignments: mocks.dispatch }))
vi.mock('../session-registry', () => ({ getSession: () => ({ projectPath: '/project' }) }))
vi.mock('../session-assignments', () => ({ getAssignment: mocks.assignment, updateAssignment: vi.fn() }))
vi.mock('../agent', () => ({ interruptSession: mocks.interrupt }))
vi.mock('../project-actions', () => ({ cancelRun: vi.fn(), startAction: vi.fn() }))
vi.mock('../store', () => ({ recentProjectsStore: { list: () => [] } }))
import { executeWorkflowStep } from './runtime'

function context(checkpoint?: unknown): WorkflowStepContext {
  return { run: { id: 'run', projectPath: '/project' }, step: { id: 'worker', type: 'agent' }, attempt: 1,
    parameters: { parentSessionId: 'f87c4914-b7f5-487a-ae7e-3aa052a62484', assignment: 'Inspect the app' },
    signal: new AbortController().signal, outputs: {}, checkpoint, wait: vi.fn(),
  } as unknown as WorkflowStepContext
}

describe('managed workflow agent executor', () => {
  it('dispatches a managed assignment and saves its identity before collecting results', async () => {
    mocks.dispatch.mockResolvedValue([{ id: 'assignment' }])
    mocks.assignment.mockReturnValue({ id: 'assignment', workerSessionId: 'worker-session', status: 'completed', result: 'verified' })
    const input = context()
    expect(await executeWorkflowStep(input)).toEqual({ assignmentId: 'assignment', sessionId: 'worker-session', result: 'verified' })
    expect(input.wait).toHaveBeenCalledWith({ assignmentId: 'assignment' })
    expect(mocks.dispatch.mock.calls[0]?.[1][0].key).toBe('workflow:run:worker:1')
  })
  it('reattaches to the persisted assignment after restart without redispatching', async () => {
    mocks.dispatch.mockClear()
    mocks.assignment.mockReturnValue({ id: 'saved', workerSessionId: 'worker-session', status: 'completed', result: 'saved result' })
    expect(await executeWorkflowStep(context({ assignmentId: 'saved' }))).toMatchObject({ assignmentId: 'saved', result: 'saved result' })
    expect(mocks.dispatch).not.toHaveBeenCalled()
  })
  it('reports interrupted work rather than retrying the worker', async () => {
    mocks.assignment.mockReturnValue({ id: 'saved', status: 'interrupted', result: 'inspect before retry' })
    await expect(executeWorkflowStep(context({ assignmentId: 'saved' }))).rejects.toThrow('inspect before retry')
  })
})

it('uses the persisted workspace and accepts a ready dev server as evidence', async () => {
  const { startAction } = await import('../project-actions')
  vi.mocked(startAction).mockResolvedValue({
    run: { id: 'server-run' },
    settled: Promise.resolve({ id: 'server-run', status: 'ready', url: 'http://localhost:3000', worktreePath: '/saved-workspace', revision: 'revision', outputTail: '', exitCode: null }),
  } as unknown as Awaited<ReturnType<typeof startAction>>)
  const input = context()
  input.run = { ...input.run, trigger: JSON.stringify({ worktreePath: '/saved-workspace' }) }
  input.step = { ...input.step, type: 'action' }
  input.parameters = { actionId: 'dev' }
  expect(await executeWorkflowStep(input)).toMatchObject({ actionRunId: 'server-run', url: 'http://localhost:3000', revision: 'revision' })
  expect(startAction).toHaveBeenCalledWith(expect.objectContaining({ worktreePath: '/saved-workspace' }))
})

it('interrupts a pending assignment if cancellation arrives during dispatch', async () => {
  mocks.dispatch.mockResolvedValue([{ id: 'pending' }])
  mocks.assignment.mockReturnValue({ id: 'pending', workerSessionId: 'pending-worker', status: 'running' })
  const controller = new AbortController()
  controller.abort()
  const input = { ...context(), signal: controller.signal }
  await expect(executeWorkflowStep(input)).rejects.toThrow()
  expect(mocks.interrupt).toHaveBeenCalledWith('pending-worker')
})
