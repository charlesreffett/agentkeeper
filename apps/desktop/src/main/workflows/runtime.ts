import { approvals, isApproved, nextRunAt, WorkflowDispatcher } from './automation'
import { t } from '../translate'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { recentProjectsStore } from '../store'
import { cancelRun, requireTrustedAction, startAction } from '../project-actions'
import { loadWorkflows } from './definitions'
import { getAssignment, updateAssignment } from '../session-assignments'
import * as registry from '../session-registry'
import { PRECHECK_STEP_ID, type WorkflowDefinition } from '../../shared/workflow'
import type { WorkflowOverview } from '../../shared/ipc-contract'
import { WorkflowEngine, type WorkflowPrecheck, type WorkflowStepContext } from './engine'

const actionParameters = z.object({
  actionId: z.string().min(1),
  allowFailure: z.boolean().default(false),
}).strict()

const waitParameters = z.object({ until: z.iso.datetime({ offset: true }) }).strict()

export async function executeWorkflowStep({ run, step, parameters, signal, wait, checkpoint, attempt }: WorkflowStepContext): Promise<unknown> {
  if (step.type === 'agent') {
    const { parentSessionId: requestedParent, assignment } = z.object({ parentSessionId: z.string().uuid().optional(), assignment: z.string().min(1).max(8000) }).strict().parse(parameters)
    const parentSessionId = z.string().uuid().parse(requestedParent ?? JSON.parse(run.trigger).parentSessionId)
    const parent = registry.getSession(parentSessionId)
    if (!parent || parent.projectPath !== run.projectPath) throw new Error(t('errors.workflows.projectUnavailable'))
    const { dispatchSessionAssignments } = await import('../orchestrator')
    let assignmentId = (checkpoint as { assignmentId?: string } | undefined)?.assignmentId
    if (!assignmentId) {
      const [result] = await dispatchSessionAssignments(parentSessionId, [{ key: `workflow:${run.id}:${step.id}:${attempt}`, title: step.id, assignment, isolation: 'shared' }], () => !signal.aborted)
      if (!result || !('id' in result)) throw new Error(t('errors.workflows.executorUnavailable', { step: 'agent' }))
      assignmentId = result.id
    }
    const cancel = async () => {
      const entry = getAssignment(assignmentId!)
      if (entry && ['queued', 'running'].includes(entry.status)) {
        updateAssignment(entry.id, entry.workerSessionId, 'interrupted', 'Workflow cancelled') // i18n-ignore: persisted technical reason
        const { interruptSession } = await import('../agent')
        await interruptSession(entry.workerSessionId)
      }
    }
    const onAbort = () => { void cancel().catch(error => console.error('[workflows] Worker interruption failed:', error)) }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      if (signal.aborted) { await cancel(); signal.throwIfAborted() }
      wait({ assignmentId })
      for (;;) {
        signal.throwIfAborted()
        const entry = getAssignment(assignmentId!)
        if (!entry) throw new Error(t('errors.workflows.stepNotRun'))
        if (!['queued', 'running'].includes(entry.status)) {
          if (entry.status !== 'completed') throw new Error(entry.result ?? entry.status)
          return { assignmentId: entry.id, sessionId: entry.workerSessionId, result: entry.result }
        }
        await delay(250, undefined, { signal })
      }
    } finally { signal.removeEventListener('abort', onAbort) }
  }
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
  const workspace = JSON.parse(run.trigger).worktreePath ?? projectPath
  const action = await startAction({ projectPath, worktreePath: workspace, actionId, trigger: 'feature' })
  const cancel = () => { cancelRun(action.run.id) }
  signal.addEventListener('abort', cancel, { once: true })
  if (signal.aborted) cancel()
  try {
    const result = await action.settled
    signal.throwIfAborted()
    if (!['succeeded', 'ready'].includes(result.status) && !allowFailure) {
      throw new Error(t('errors.workflows.actionFailed', {
        actionId, status: result.status,
        exitCode: result.exitCode ?? t('errors.workflows.exitCodeUnavailable'),
        tail: result.outputTail,
      }))
    }
    return { actionRunId: result.id, url: result.url, worktreePath: result.worktreePath, revision: result.revision, exitCode: result.exitCode, tail: result.outputTail }
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

const PRECHECK_TAIL = 2_000

/** Only an exit code or a timeout is an answer; anything else means the question could not be asked. */
export const runPrecheck: WorkflowPrecheck = async ({ projectPath }, actionId, signal) => {
  const { action } = await requireTrustedAction(projectPath, actionId)
  if (action.kind !== 'task') throw new Error(t('errors.workflows.precheckNotTask', { actionId }))
  signal.throwIfAborted()
  const { run, settled } = await startAction({ projectPath, worktreePath: projectPath, actionId, trigger: 'feature' })
  const cancel = () => { cancelRun(run.id) }
  signal.addEventListener('abort', cancel, { once: true })
  if (signal.aborted) cancel()
  try {
    const { id, status, exitCode, worktreePath, revision, outputTail } = await settled
    const tail = outputTail.slice(-PRECHECK_TAIL)
    const output = { actionRunId: id, worktreePath, revision, exitCode }
    if (status === 'succeeded') return { passed: true, output }
    if (status === 'timed_out') return { passed: false, output, reason: t('errors.workflows.precheckTimedOut', { actionId, tail }) }
    if (status === 'failed' && exitCode !== null) return { passed: false, output, reason: t('errors.workflows.precheckFailed', { actionId, exitCode, tail }) }
    throw new Error(t('errors.workflows.actionFailed', { actionId, status, exitCode: exitCode ?? t('errors.workflows.exitCodeUnavailable'), tail }))
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

export const workflowEngine = new WorkflowEngine(executeWorkflowStep, runPrecheck)
export const workflowDispatcher = new WorkflowDispatcher(workflowEngine)

export async function startManualWorkflow(projectPath: string, id: string, inputs: Record<string, unknown>, parentSessionId?: string): Promise<string> {
  if (parentSessionId && registry.getSession(parentSessionId)?.projectPath !== projectPath) throw new Error(t('errors.workflows.projectUnavailable'))
  if (!recentProjectsStore.list().some((project) => project.path === projectPath)) {
    throw new Error(t('errors.workflows.projectUnavailable'))
  }
  const file = (await loadWorkflows(projectPath)).find((candidate) => candidate.id === id)
  if (!file?.definition?.triggers.some((trigger) => 'manual' in trigger)) {
    throw new Error(t('errors.workflows.manualTriggerUnavailable'))
  }
  if (file.definition.steps.some((step) => !['action', 'wait', 'agent', 'gate'].includes(step.type))) {
    throw new Error(t('errors.workflows.unsupportedSteps'))
  }
  return workflowEngine.start(projectPath, file, { manual: true, parentSessionId, worktreePath: (parentSessionId && registry.getSession(parentSessionId)?.worktreePath) || projectPath }, inputs)
}

export async function inspectWorkflows(projectPath: string): Promise<WorkflowOverview> {
  const files = await loadWorkflows(projectPath)
  const states = approvals(projectPath)
  return {
    definitions: files.map((file) => ({
      id: file.id, name: file.definition?.name ?? file.id, errors: file.errors,
      hash: file.hash, scope: file.scope, source: file.source, triggers: file.definition?.triggers ?? [], precheck: file.definition?.precheck,
    })),
    approvals: [...states].map(([id, state]) => {
      const file = files.find((candidate) => candidate.id === id && isApproved(projectPath, candidate, state))
      return { id, active: !!file, inputs: state.inputs, parentSessionId: state.parentSessionId, error: state.error, nextRunAt: file && nextRunAt(file) }
    }),
    runs: workflowEngine.list(projectPath).map((run) => {
      const { steps } = JSON.parse(run.definition) as WorkflowDefinition
      const { parentSessionId: _parent, worktreePath: _worktree, ...trigger } = JSON.parse(run.trigger) as Record<string, unknown>
      return {
        id: run.id, workflowId: run.workflowId, status: run.status, planId: run.planId, trigger, startedAt: run.startedAt,
        steps: workflowEngine.attempts(run.id).filter((step) => !step.superseded).map((step) => ({
          stepId: step.stepId, attempt: step.attempt, status: step.status, output: step.output, error: step.error,
          gate: steps.some((item) => item.id === step.stepId && item.type === 'gate'),
          precheck: step.stepId === PRECHECK_STEP_ID,
        })),
      }
    }),
  }
}
