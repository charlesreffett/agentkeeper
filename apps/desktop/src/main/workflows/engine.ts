import { t } from '../translate'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { and, desc, eq, inArray, isNotNull, or } from 'drizzle-orm'
import { z } from 'zod'
import { createWorkflowDefinitionSchema, PRECHECK_STEP_ID, type WorkflowDefinition, type WorkflowStep } from '../../shared/workflow'
import type { WorkflowGate } from '../../shared/ipc-contract'
import { canonicalPath } from '../canonical-path'
import { getDb } from '../db'
import { workflowRuns, workflowSteps } from '../db/schema'
import { createPlan, getPlan, updatePlan } from '../plans'
import { renderWorkflowValue, type WorkflowFile } from './definitions'

const workflowDefinitionSchema = createWorkflowDefinitionSchema(t)

type Run = typeof workflowRuns.$inferSelect
type Attempt = typeof workflowSteps.$inferSelect
type Values = Record<string, unknown>
const activeStatuses = ['queued', 'running', 'waiting'] as const
const unsettled = new Map<string, Promise<unknown>>()

function processStart(pid: number): string | null {
  const options = { encoding: 'utf8' as const, timeout: 3000, windowsHide: true, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } } // i18n-ignore: process environment value
  if (process.platform === 'win32') {
    return execFileSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`,
      ], options).trim()
  }
  const row = execFileSync('ps', ['-p', String(pid), '-o', 'state=', '-o', 'lstart='], options).trim()
  if (/^Z/.test(row)) return null
  return row.replace(/^\S+\s+/, '')
}

let ownStart: string | undefined
function localProcessStart(): string {
  const start = ownStart ??= processStart(process.pid) ?? undefined
  if (!start) throw new Error(t('errors.workflows.processIdentityUnavailable'))
  return start
}

function pidExists(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

function ownerIsAlive({ ownerPid, ownerStartedAt }: Pick<Run, 'ownerPid' | 'ownerStartedAt'>): boolean {
  if (ownerPid === null || !pidExists(ownerPid)) return false
  try {
    const startedAt = ownerPid === process.pid ? localProcessStart() : processStart(ownerPid)
    return startedAt !== null && (startedAt ? startedAt === ownerStartedAt : pidExists(ownerPid))
  } catch {
    return pidExists(ownerPid)
  }
}

export interface WorkflowStepContext {
  run: Run
  step: WorkflowStep
  parameters: Values
  outputs: Values
  signal: AbortSignal
  attempt: number
  checkpoint: unknown
  wait: (checkpoint: unknown) => void
}

type Executor = (context: WorkflowStepContext) => Promise<unknown>

/** Throws when the precheck could not be done at all, which fails the run instead of skipping it. */
export type WorkflowPrecheck = (run: Run, actionId: string, signal: AbortSignal) => Promise<{ passed: boolean; reason?: string; output: Values }>

export function workflowInputs(file: WorkflowFile, supplied: Values): string {
  if (!file.definition) throw new Error(t('errors.workflows.invalidDefinition'))
  const definition = file.definition
  const inputs = Object.fromEntries(Object.entries(definition.inputs?.properties ?? {})
    .filter(([, field]) => field.default !== undefined).map(([key, field]) => [key, field.default]))
  for (const [key, value] of Object.entries(supplied)) {
    Object.defineProperty(inputs, key, { value, enumerable: true, configurable: true })
  }
  for (const key of definition.inputs?.required ?? []) {
    if (!Object.hasOwn(inputs, key)) throw new Error(t('errors.workflows.missingInput', { key }))
  }
  for (const [key, value] of Object.entries(inputs)) {
    const field = definition.inputs?.properties[key]
    const type = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value
    if (!field || !Object.hasOwn(definition.inputs!.properties, key) ||
        (field.type === 'integer' ? !Number.isInteger(value) : field.type !== type)) {
      throw new Error(t('errors.workflows.invalidInput', { key }))
    }
  }

  return JSON.stringify(z.record(z.string(), z.json()).parse(inputs))
}

export class WorkflowEngine {
  private active = new Map<string, AbortController>()

  private stopping = false

  constructor(
    private readonly execute: Executor,
    private readonly precheck: WorkflowPrecheck = async () => { throw new Error(t('errors.workflows.executorUnavailable', { step: 'precheck' })) },
  ) {}

  /** Stopping the runtime also stops its actions, which must not count as the answer of a precheck. */
  stop(): void {
    this.stopping = true
  }

  get activeCount(): number {
    return this.active.size
  }

  isRunning(): boolean {
    return this.active.size > 0
  }

  /** Unlike isRunning(), false while every run waits: for a gate, a time, or a session, which counts by itself. */
  isWorking(): boolean {
    return this.active.size > 0 && !!getDb().select({ id: workflowRuns.id }).from(workflowRuns)
      .where(and(inArray(workflowRuns.id, [...this.active.keys()]), inArray(workflowRuns.status, ['queued', 'running']))).get()
  }

  get(id: string): Run | undefined {
    return getDb().select().from(workflowRuns).where(eq(workflowRuns.id, id)).get()
  }

  attempts(id: string): Attempt[] {
    return getDb().select().from(workflowSteps).where(eq(workflowSteps.runId, id))
      .orderBy(desc(workflowSteps.attempt)).all()
  }

  start(projectPath: string, file: WorkflowFile, trigger: Values, supplied: Values, claim?: () => void): string {
    const serializedInputs = workflowInputs(file, supplied)
    const definition = file.definition!
    const projectIdentity = canonicalPath(projectPath)
    if (!definition.allowOverlap) this.requireSettled(projectIdentity, file.id)

    const id = randomUUID()
    const db = getDb()
    db.transaction((tx) => {
      if (!definition.allowOverlap && tx.select({ status: workflowRuns.status, ownerPid: workflowRuns.ownerPid, ownerStartedAt: workflowRuns.ownerStartedAt }).from(workflowRuns).where(and(
        eq(workflowRuns.projectIdentity, projectIdentity), eq(workflowRuns.workflowId, file.id),
        or(inArray(workflowRuns.status, activeStatuses), isNotNull(workflowRuns.ownerPid)),
      )).all().some((run) => activeStatuses.some((status) => status === run.status) || ownerIsAlive(run))) {
        throw new Error(t('errors.workflows.activeRun'))
      }
      claim?.()
      tx.insert(workflowRuns).values({
        id, projectPath, projectIdentity, workflowId: file.id, definitionHash: file.hash,
        definition: JSON.stringify(definition), trigger: JSON.stringify(trigger),
        inputs: serializedInputs, status: 'queued',
      }).run()
    }, { behavior: 'immediate' })
    void this.resume(id)
    return id
  }

  async recover(): Promise<void> {
    const runs = getDb().select({ id: workflowRuns.id }).from(workflowRuns)
      .where(inArray(workflowRuns.status, activeStatuses)).all()
    await Promise.all(runs.map(({ id }) => this.resume(id)))
  }

  cancel(id: string): boolean {
    const db = getDb()
    const changed = db.transaction((tx) => {
      const run = tx.select().from(workflowRuns).where(eq(workflowRuns.id, id)).get()
      if (!run || (ownerIsAlive(run) && !this.active.has(id))) return false
      const endedAt = Date.now()
      const result = tx.update(workflowRuns).set({ status: 'cancelled', endedAt })
        .where(and(eq(workflowRuns.id, id), inArray(workflowRuns.status, activeStatuses))).run()
      if (result.changes) tx.update(workflowSteps).set({ status: 'cancelled', endedAt })
        .where(and(eq(workflowSteps.runId, id), inArray(workflowSteps.status, ['running', 'waiting']))).run()
      return result.changes > 0
    }, { behavior: 'immediate' })
    if (changed) this.active.get(id)?.abort()
    return changed
  }

  list(projectPath: string): Run[] {
    return getDb().select().from(workflowRuns).where(eq(workflowRuns.projectIdentity, canonicalPath(projectPath))).orderBy(desc(workflowRuns.startedAt)).limit(50).all()
  }

  decideGate(id: string, stepId: string, attempt: number, approved: boolean): boolean {
    return getDb().transaction((tx) => {
      const run = tx.select().from(workflowRuns).where(eq(workflowRuns.id, id)).get()
      if (!run || run.status !== 'waiting') return false
      const definition = workflowDefinitionSchema.parse(JSON.parse(run.definition))
      if (!definition.steps.some(step => step.id === stepId && step.type === 'gate')) return false
      const key = and(eq(workflowSteps.runId, id), eq(workflowSteps.stepId, stepId), eq(workflowSteps.attempt, attempt), eq(workflowSteps.status, 'waiting'))
      const row = tx.select().from(workflowSteps).where(key).get()
      if (!row || row.superseded || (row.output && JSON.parse(row.output).decision !== undefined)) return false
      tx.update(workflowSteps).set({ output: JSON.stringify({ ...(row.output ? JSON.parse(row.output) : {}), decision: approved, decidedAt: Date.now() }) }).where(key).run()
      return true
    }, { behavior: 'immediate' })
  }

  /** Gates of every project that wait for an answer. */
  waitingGates(): WorkflowGate[] {
    const rows = getDb().select({ run: workflowRuns, step: workflowSteps }).from(workflowSteps)
      .innerJoin(workflowRuns, eq(workflowSteps.runId, workflowRuns.id))
      .where(and(eq(workflowRuns.status, 'waiting'), eq(workflowSteps.status, 'waiting'), eq(workflowSteps.superseded, false))).all()
    return rows.flatMap(({ run, step }) => {
      const definition = JSON.parse(run.definition) as WorkflowDefinition
      if (!definition.steps.some(({ id, type }) => id === step.stepId && type === 'gate')) return []
      const output = JSON.parse(step.output ?? '{}') as { prompt?: unknown; decision?: unknown }
      if (output.decision !== undefined) return []
      return [{
        runId: run.id, stepId: step.stepId, attempt: step.attempt, projectPath: run.projectPath, name: definition.name,
        prompt: typeof output.prompt === 'string' ? output.prompt : JSON.stringify(output.prompt ?? ''), since: step.startedAt ?? 0,
      }]
    })
  }

  async retryFromStep(id: string, stepId: string): Promise<void> {
    const run = this.get(id)
    if (!run || run.status !== 'failed' || this.active.has(id) || unsettled.has(id)) throw new Error(t('errors.workflows.retryUnavailable'))
    const definition = workflowDefinitionSchema.parse(JSON.parse(run.definition))
    if (!definition.allowOverlap) this.requireSettled(run.projectIdentity, run.workflowId)
    const steps = definition.steps.map((step) => step.id)
    const index = steps.indexOf(stepId)
    if (index < 0 || !this.attempts(id).some((attempt) => attempt.stepId === stepId)) {
      throw new Error(t('errors.workflows.stepNotRun'))
    }
    getDb().transaction((tx) => {
      const current = tx.select().from(workflowRuns).where(eq(workflowRuns.id, id)).get()
      if (current?.status !== 'failed' || ownerIsAlive(current)) {
        throw new Error(t('errors.workflows.retryUnavailable'))
      }
      if (!definition.allowOverlap && tx.select({ status: workflowRuns.status, ownerPid: workflowRuns.ownerPid, ownerStartedAt: workflowRuns.ownerStartedAt }).from(workflowRuns).where(and(
        eq(workflowRuns.projectIdentity, run.projectIdentity), eq(workflowRuns.workflowId, run.workflowId),
        or(inArray(workflowRuns.status, activeStatuses), isNotNull(workflowRuns.ownerPid)),
      )).all().some((run) => activeStatuses.some((status) => status === run.status) || ownerIsAlive(run))) {
        throw new Error(t('errors.workflows.activeRun'))
      }
      tx.update(workflowSteps).set({ superseded: true }).where(and(
        eq(workflowSteps.runId, id), inArray(workflowSteps.stepId, steps.slice(index)),
      )).run()
      tx.update(workflowRuns).set({ status: 'queued', endedAt: null }).where(eq(workflowRuns.id, id)).run()
    }, { behavior: 'immediate' })
    await this.resume(id)
  }

  async resume(id: string): Promise<void> {
    if (this.active.has(id)) return
    const token = randomUUID()
    const db = getDb()
    const run = db.transaction((tx) => {
      const candidate = tx.select().from(workflowRuns).where(and(
        eq(workflowRuns.id, id), inArray(workflowRuns.status, activeStatuses),
      )).get()
      if (!candidate) return
      if (ownerIsAlive(candidate)) return
      tx.update(workflowRuns).set({ ownerPid: process.pid, ownerStartedAt: localProcessStart(), ownerToken: token }).where(eq(workflowRuns.id, id)).run()
      return candidate
    }, { behavior: 'immediate' })
    if (!run) return
    const controller = new AbortController()
    this.active.set(id, controller)
    try {
      await this.run(run, controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) {
        this.updateRun(id, { status: 'failed', endedAt: Date.now() })
        console.error('[workflows] Run failed:', error)
      }
    } finally {
      this.active.delete(id)
      const release = () => db.update(workflowRuns).set({ ownerPid: null, ownerStartedAt: null, ownerToken: null }).where(and(
        eq(workflowRuns.id, id), eq(workflowRuns.ownerToken, token),
      )).run()
      const pending = unsettled.get(id)
      if (pending) void pending.then(release, release).catch(console.error)
      else release()
    }
  }

  private requireSettled(projectIdentity: string, workflowId: string): void {
    for (const id of unsettled.keys()) {
      const run = this.get(id)
      if (run?.projectIdentity === projectIdentity && run.workflowId === workflowId && !activeStatuses.some((status) => status === run.status)) {
        throw new Error(t('errors.workflows.executorStopping'))
      }
    }
  }

  private updateRun(id: string, patch: Partial<Run>): void {
    getDb().update(workflowRuns).set(patch).where(eq(workflowRuns.id, id)).run()
  }

  /** Whether the run may go on. Otherwise it has ended, or the next start of the runtime asks again. */
  private async passesPrecheck(run: Run, actionId: string, signal: AbortSignal): Promise<boolean> {
    const db = getDb()
    const [previous] = this.attempts(run.id).filter(({ stepId }) => stepId === PRECHECK_STEP_ID)
    if (previous?.status === 'succeeded') return true
    const attempt = (previous?.attempt ?? 0) + 1
    const key = and(eq(workflowSteps.runId, run.id), eq(workflowSteps.stepId, PRECHECK_STEP_ID))
    const startedAt = Date.now()
    db.transaction((tx) => {
      tx.update(workflowSteps).set({ status: 'failed', error: 'interrupted', endedAt: startedAt, superseded: true }).where(key).run()
      tx.insert(workflowSteps).values({ runId: run.id, stepId: PRECHECK_STEP_ID, attempt, status: 'running', startedAt }).run()
      tx.update(workflowRuns).set({ status: 'running', startedAt: run.startedAt ?? startedAt }).where(eq(workflowRuns.id, run.id)).run()
    })
    const finish = (status: 'succeeded' | 'skipped' | 'failed', output: Values | null, error: string | null): boolean => {
      // A cancelled run already has its final state.
      if (signal.aborted || this.stopping) return false
      const endedAt = Date.now()
      db.transaction((tx) => {
        tx.update(workflowSteps).set({ status, output: output && JSON.stringify(output), error, endedAt }).where(and(key, eq(workflowSteps.attempt, attempt))).run()
        if (status !== 'succeeded') tx.update(workflowRuns).set({ status, endedAt }).where(eq(workflowRuns.id, run.id)).run()
      })
      return status === 'succeeded'
    }
    try {
      const { passed, reason, output } = await this.precheck(run, actionId, signal)
      return finish(passed ? 'succeeded' : 'skipped', output, reason ?? null)
    } catch (error) {
      return finish('failed', null, error instanceof Error ? error.message : String(error))
    }
  }

  private async run(run: Run, signal: AbortSignal): Promise<void> {
    const db = getDb()
    const definition = workflowDefinitionSchema.parse(JSON.parse(run.definition))
    if (definition.precheck && !JSON.parse(run.trigger).manual && !await this.passesPrecheck(run, definition.precheck, signal)) return
    const plan = (run.planId && await getPlan(run.projectPath, run.planId)) || await createPlan(run.projectPath, {
      title: definition.name, status: 'running', estimatedMinutes: 0,
      steps: definition.steps.map((step) => ({
        id: step.id, status: 'pending', title: step.id, agent: step.type, model: '', estimatedMinutes: 0, parallel: false,
      })),
    }, run.id)
    signal.throwIfAborted()
    this.updateRun(run.id, { planId: plan.id, status: 'running', startedAt: this.get(run.id)?.startedAt ?? Date.now() })
    const trigger = JSON.parse(run.trigger) as Values
    const inputs = JSON.parse(run.inputs) as Values
    const outputs: Values = Object.create(null)
    const attempts = this.attempts(run.id)
    for (const [index, step] of definition.steps.entries()) {
      signal.throwIfAborted()
      const history = attempts.filter((attempt) => attempt.stepId === step.id)
      const previous = history.find((attempt) => !attempt.superseded)
      const retryBoundary = history.find((attempt) => attempt.superseded)?.attempt ?? 0
      const planStep = plan.steps[index]
      const checkpoint = async (status: Attempt['status'], time?: number) => {
        if (!planStep) return
        await updatePlan(run.projectPath, plan.id, {
          stepId: planStep.id,
          stepPatch: {
            status: status === 'succeeded' ? 'complete' : status === 'cancelled' ? 'skipped' : status === 'waiting' ? 'running' : status,
            ...(status === 'running' ? { startedAt: time } : status === 'failed' ? { failedAt: time } : { completedAt: time }),
          },
        })
      }
      if (previous?.status === 'succeeded' || previous?.status === 'skipped') {
        if (previous.output !== null) outputs[step.id] = JSON.parse(previous.output)
        await checkpoint(previous.status, previous.endedAt ?? undefined)
        continue
      }

      const condition = step.if
      let attempt = previous?.attempt ?? retryBoundary
      let waiting = previous?.status === 'waiting'
      if (previous?.status === 'running') {
        db.update(workflowSteps).set({ status: 'failed', error: 'interrupted', endedAt: Date.now() })
          .where(and(eq(workflowSteps.runId, run.id), eq(workflowSteps.stepId, step.id),
            eq(workflowSteps.attempt, attempt))).run()
        if (!step.idempotent) {
          this.updateRun(run.id, { status: 'failed', endedAt: Date.now() })
          await checkpoint('failed', Date.now())
          return
        }
      }
      if (previous?.status === 'failed' &&
          (previous.error === 'interrupted' ? !step.idempotent : attempt - retryBoundary > (step.retry?.max ?? 0))) {
        this.updateRun(run.id, { status: 'failed', endedAt: Date.now() })
        await checkpoint('failed', previous.endedAt ?? undefined)
        return
      }
      for (;;) {
        signal.throwIfAborted()
        const startedAt = Date.now()
        if (!waiting) {
          db.insert(workflowSteps).values({ runId: run.id, stepId: step.id, attempt: ++attempt, status: 'running', startedAt }).run()
        }
        const key = and(eq(workflowSteps.runId, run.id), eq(workflowSteps.stepId, step.id), eq(workflowSteps.attempt, attempt))
        if (waiting) db.update(workflowSteps).set({ status: 'running' }).where(key).run()
        const finish = (status: Attempt['status'], output: string | null, error: string | null) => {
          db.transaction((tx) => {
            tx.update(workflowSteps).set({ status, output, error, endedAt: Date.now() }).where(key).run()
            tx.update(workflowRuns).set({ status: 'running' }).where(eq(workflowRuns.id, run.id)).run()
          })
        }
        await checkpoint('running', startedAt)
        let status: Attempt['status']
        try {
          signal.throwIfAborted()
          if (condition !== undefined && !renderWorkflowValue(condition, inputs, outputs, trigger)) {
            status = 'skipped'
            finish(status, null, null)
          } else {
            const stepSignal = step.timeoutSec
              ? AbortSignal.any([signal, AbortSignal.timeout(Math.min(2_147_483_647, Math.ceil(step.timeoutSec * 1000)))])
              : signal
            const context: WorkflowStepContext = {
              run: { ...run, planId: plan.id }, step, attempt, outputs, signal: stepSignal,
              parameters: renderWorkflowValue(step.with, inputs, outputs, trigger) as Values,
              checkpoint: waiting && previous?.output != null ? JSON.parse(previous.output) : undefined,
              wait: (value) => {
                stepSignal.throwIfAborted()
                db.transaction((tx) => {
                  tx.update(workflowSteps).set({ status: 'waiting', output: JSON.stringify(value) ?? null }).where(key).run()
                  tx.update(workflowRuns).set({ status: 'waiting' }).where(eq(workflowRuns.id, run.id)).run()
                })
              },
            }
            const executing = step.type === 'gate' ? (async () => {
              const saved = waiting && previous?.output ? JSON.parse(previous.output) : {}
              context.wait({ prompt: context.parameters.prompt, ...saved })
              for (;;) {
                stepSignal.throwIfAborted()
                const row = db.select().from(workflowSteps).where(key).get()
                const decision = row?.output ? JSON.parse(row.output) : {}
                if (decision.decision === true) return decision
                if (decision.decision === false) throw new Error(t('errors.workflows.gateRejected'))
                await delay(250, undefined, { signal: stepSignal })
              }
            })() : this.execute(context)
            unsettled.set(run.id, executing)
            const release = () => unsettled.delete(run.id)
            void executing.then(release, release)
            let abort: (() => void) | undefined
            const deadline = new Promise<never>((_, reject) => {
              abort = () => reject(stepSignal.reason)
              if (stepSignal.aborted) abort()
              else stepSignal.addEventListener('abort', abort, { once: true })
            })
            const output = await Promise.race([executing, deadline]).finally(() => {
              if (abort) stepSignal.removeEventListener('abort', abort)
            })
            stepSignal.throwIfAborted()
            status = 'succeeded'
            finish(status, JSON.stringify(output) ?? null, null)
            outputs[step.id] = output
          }
        } catch (error) {
          if (signal.aborted) return
          status = 'failed'
          finish(status, step.type === 'gate' ? (db.select().from(workflowSteps).where(key).get()?.output ?? null) : null, error instanceof Error ? error.message : String(error))
        }
        if (signal.aborted) return
        const exhausted = status === 'failed' && (unsettled.has(run.id) || attempt - retryBoundary > (step.retry?.max ?? 0))
        if (exhausted) this.updateRun(run.id, { status: 'failed', endedAt: Date.now() })
        await checkpoint(status, Date.now())
        if (status !== 'failed') break
        if (exhausted) return
        waiting = false
        await delay(Math.min(2_147_483_647, (step.retry?.backoff ?? 0) * 1000), undefined, { signal })
      }
    }
    signal.throwIfAborted()
    this.updateRun(run.id, { status: 'succeeded', endedAt: Date.now() })
    await updatePlan(run.projectPath, plan.id, { status: 'complete' })
  }
}
