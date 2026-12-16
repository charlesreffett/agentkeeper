import { t } from '../translate'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { recentProjectsStore } from '../store'
import { cancelRun, startAction } from '../project-actions'
import { loadWorkflows } from './definitions'
import { WorkflowEngine } from './engine'

const actionParameters = z.object({
  actionId: z.string().min(1),
  allowFailure: z.boolean().default(false),
}).strict()

const waitParameters = z.object({ until: z.iso.datetime({ offset: true }) }).strict()

export const workflowEngine = new WorkflowEngine(async ({ run, step, parameters, signal, wait }) => {
  if (step.type === 'wait') {
    const { until } = waitParameters.parse(parameters)
    const timestamp = Date.parse(until)
    if (!Number.isFinite(timestamp)) throw new Error(t('errors.workflows.invalidWait'))
    if (timestamp > Date.now()) wait({ until })
    while (timestamp > Date.now()) {
      await delay(Math.min(2_147_483_647, timestamp - Date.now()), undefined, { signal })
    }
    return { until }
  }
  if (step.type !== 'action') throw new Error(t('errors.workflows.executorUnavailable', { step: step.type }))
  const { actionId, allowFailure } = actionParameters.parse(parameters)
  const projectPath = run.projectPath
  signal.throwIfAborted()
  const action = await startAction({ projectPath, worktreePath: projectPath, actionId, trigger: 'feature' })
  const cancel = () => { cancelRun(action.run.id) }
  signal.addEventListener('abort', cancel, { once: true })
  if (signal.aborted) cancel()
  try {
    const result = await action.settled
    signal.throwIfAborted()
    if (result.status !== 'succeeded' && !allowFailure) {
      throw new Error(t('errors.workflows.actionFailed', {
        actionId, status: result.status,
        exitCode: result.exitCode ?? t('errors.workflows.exitCodeUnavailable'),
        tail: result.outputTail,
      }))
    }
    return { actionRunId: result.id, exitCode: result.exitCode, tail: result.outputTail }
  } finally {
    signal.removeEventListener('abort', cancel)
  }
})

export async function startManualWorkflow(projectPath: string, id: string, inputs: Record<string, unknown>): Promise<string> {
  if (!recentProjectsStore.list().some((project) => project.path === projectPath)) {
    throw new Error(t('errors.workflows.projectUnavailable'))
  }
  const file = (await loadWorkflows(projectPath)).find((candidate) => candidate.id === id)
  if (!file?.definition?.triggers.some((trigger) => 'manual' in trigger)) {
    throw new Error(t('errors.workflows.manualTriggerUnavailable'))
  }
  if (file.definition.steps.some((step) => step.type !== 'action' && step.type !== 'wait')) {
    throw new Error(t('errors.workflows.unsupportedSteps'))
  }
  return workflowEngine.start(projectPath, file, { manual: true }, inputs)
}
