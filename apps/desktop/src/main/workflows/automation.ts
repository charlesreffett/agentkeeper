import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { MINUTE_MS, nextOccurrence } from '../../shared/cron'
import type { WorkflowApproval } from '../../shared/ipc-contract'
import { providerDelivery, type ProviderDelivery as Delivery, type WorkflowTrigger } from '../../shared/workflow'
import { canonicalPath } from '../canonical-path'
import { getDb } from '../db'
import { workflowAutomation as table } from '../db/schema'
import { listPlans } from '../plans'
import * as registry from '../session-registry'
import { recentProjectsStore } from '../store'
import { t } from '../translate'
import { loadWorkflows, type WorkflowFile } from './definitions'
import { workflowInputs, type WorkflowEngine } from './engine'

const TICK_MS = 15_000
// A clock set back by less than this holds schedules until it catches up, so
// nothing runs twice. Beyond it the earlier time was wrong, and waiting for it
// could stop a schedule for years.
const CLOCK_CORRECTION_MS = 60 * MINUTE_MS

// Providers report changes once, so only recent occurrences can come again.
const MAX_SEEN = 500

type Schedule = Extract<WorkflowTrigger, { schedule: string }>

interface Approval {
  /** Makes each approval distinct, so work begun under an earlier one cannot claim a run. */
  token: string
  hash: string
  scope: WorkflowFile['scope']
  identity: string
  inputs: Record<string, unknown>
  parentSessionId?: string
  /** The last minute whose schedules were considered. */
  cursor: number
  /** Occurrences already handled, and the last state seen of each work item. Oldest first. */
  seen: Record<string, string>
  error?: string
}

const key = (path: string, id: string) => and(eq(table.projectPath, path), eq(table.workflowId, id))
const minute = (time: number) => Math.floor(time / MINUTE_MS) * MINUTE_MS
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The occurrence a schedule owes at `now`: the current minute, or with `runOnce` the first one missed. */
export function due(schedule: Schedule, cursor: number, now: number): number | undefined {
  if (cursor >= now) return undefined
  return nextOccurrence(schedule.schedule, schedule.tz, schedule.catchUp === 'skip' ? now - MINUTE_MS : cursor, now)
}

/** What tells one occurrence of an event from the next, as a key and value of `Approval.seen`. */
function occurrence({ event, payload }: Delivery): [string, string] {
  if (event === 'workItem.statusChanged') return [`jira:${payload.workItemId}`, payload.statusCategory]
  const pr = `${payload.repo.toLowerCase()}#${payload.number}`
  switch (event) {
    // Approvals stored before the other events existed have this key.
    case 'pullRequest.merged': return [`pr:${pr}`, 'merged']
    case 'pullRequest.opened': return [`opened:${pr}`, 'seen']
    case 'pullRequest.checksFailed': return [`checksFailed:${pr}@${payload.headSha.toLowerCase()}`, 'seen']
    case 'pullRequest.reviewReceived': return [`reviewReceived:${pr}@${payload.reviewId ?? payload.headSha}`, 'seen']
    case 'pullRequest.changesRequested': return [`changesRequested:${pr}@${payload.reviewId ?? payload.headSha}`, 'seen']
  }
}

function matchingEvent(file: WorkflowFile, approval: Approval, delivery: Delivery): Delivery | undefined {
  const { event, payload } = delivery
  const [id, status] = occurrence(delivery)
  if (approval.seen[id] === status) return undefined
  const wanted = file.definition!.triggers.some((trigger) => 'event' in trigger && trigger.event === event
    && Object.entries(trigger.where ?? {}).every(([name, value]) => Reflect.get(payload, name) === value))
  // A work item also records states no trigger wants, so coming back to a wanted one counts as new.
  if (wanted || event === 'workItem.statusChanged') {
    delete approval.seen[id]
    approval.seen[id] = status
    for (const oldest of Object.keys(approval.seen).slice(0, -MAX_SEEN)) delete approval.seen[oldest]
  }
  return wanted ? delivery : undefined
}

async function concerns(path: string, delivery: Delivery): Promise<boolean> {
  if (delivery.event !== 'workItem.statusChanged') {
    const repo = delivery.payload.repo.toLowerCase()
    return recentProjectsStore.list().some((project) => project.path === path
      && project.remotes.some((remote) => remote.provider === 'github' && remote.repository?.toLowerCase() === repo))
  }
  const linked = ({ workItem }: { workItem?: { sourceId: string; itemId: string } | null }) =>
    workItem?.sourceId === 'jira' && workItem.itemId === delivery.payload.workItemId
  return registry.listSessions(path).some(linked) || (await listPlans(path)).some(linked)
}

/** Whether `file` is still exactly what the user reviewed for this project. */
export function isApproved(path: string, file: WorkflowFile, approval: Approval): boolean {
  return !!file.definition && approval.hash === file.hash && approval.scope === file.scope && approval.identity === canonicalPath(path)
}

export function approvals(path: string): Map<string, Approval> {
  return new Map(getDb().select().from(table).where(eq(table.projectPath, path)).all()
    .map((row) => [row.workflowId, JSON.parse(row.state) as Approval]))
}

export function nextRunAt(file: WorkflowFile): number | undefined {
  const times = (file.definition?.triggers ?? []).flatMap((trigger) =>
    ('schedule' in trigger ? nextOccurrence(trigger.schedule, trigger.tz, Date.now()) ?? [] : []))
  return times.length ? Math.min(...times) : undefined
}

export async function configureAutomation(path: string, id: string, options: WorkflowApproval | null): Promise<void> {
  if (options === null) {
    getDb().delete(table).where(key(path, id)).run()
    return
  }
  if (!recentProjectsStore.list().some((project) => project.path === path)) throw new Error(t('errors.workflows.projectUnavailable'))
  const file = (await loadWorkflows(path)).find((candidate) => candidate.id === id)
  if (!file?.definition?.triggers.some((trigger) => !('manual' in trigger))) throw new Error(t('errors.workflows.invalidDefinition'))
  if (file.hash !== options.hash || file.scope !== options.scope) throw new Error(t('errors.workflows.changedSinceReview'))
  let parentSessionId: string | undefined
  if (file.definition.steps.some((step) => step.type === 'agent')) {
    parentSessionId = z.string().uuid().parse(options.parentSessionId)
    const parent = registry.getSession(parentSessionId)
    if (!parent || parent.projectPath !== path || parent.parentSessionId || parent.agencyId || parent.agencyName) {
      throw new Error(t('errors.workflows.parentUnavailable'))
    }
  }
  const approval: Approval = {
    token: randomUUID(),
    hash: file.hash, scope: file.scope, identity: canonicalPath(path), parentSessionId,
    inputs: JSON.parse(workflowInputs(file, z.record(z.string(), z.json()).parse(options.inputs))),
    cursor: minute(Date.now()), seen: {},
  }
  const added = getDb().insert(table).values({ projectPath: path, workflowId: id, state: JSON.stringify(approval) }).onConflictDoNothing().run().changes
  if (!added) throw new Error(t('errors.workflows.alreadyEnabled'))
}

export class WorkflowDispatcher {
  private timer?: ReturnType<typeof setInterval>
  private queue = Promise.resolve()
  private generation = 0

  constructor(private readonly engine: WorkflowEngine) {}

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.enqueue(), TICK_MS)
    this.enqueue()
  }

  stop(): void {
    clearInterval(this.timer)
    this.timer = undefined
    this.generation++
  }

  /** Without an event, considers the schedules of the current minute. */
  enqueue(event?: unknown): void {
    if (!this.timer) return
    const generation = this.generation
    // Taken now: behind a slow project, the minute would be over before its turn.
    const now = minute(Date.now())
    this.queue = this.queue.then(() => this.dispatch(event, now, generation))
      .catch((error) => console.error('[workflows] Trigger failed:', error))
  }

  async dispatch(event?: unknown, now = minute(Date.now()), generation = this.generation): Promise<void> {
    const delivery = event === undefined ? undefined : providerDelivery.parse(event)
    const projects = getDb().selectDistinct({ path: table.projectPath }).from(table).all()
    for (const { path } of projects) {
      try {
        if (delivery ? !await concerns(path, delivery) : [...approvals(path).values()].every(({ cursor }) => cursor === now)) continue
        const files = await loadWorkflows(path)
        if (generation !== this.generation) return
        for (const [id, approval] of approvals(path)) {
          const file = files.find((candidate) => candidate.id === id)
          if (file && isApproved(path, file, approval)) this.evaluate(path, file, approval, now, delivery)
        }
      } catch (error) {
        console.error(`[workflows] Triggers of ${path} failed:`, error)
      }
    }
  }

  private evaluate(path: string, file: WorkflowFile, approval: Approval, now: number, delivery?: Delivery): void {
    const previous = JSON.stringify(approval)
    let trigger: Record<string, unknown> | undefined
    if (delivery) {
      if (!file.definition!.triggers.some((candidate) => 'event' in candidate && candidate.event === delivery.event)) return
      trigger = matchingEvent(file, approval, delivery)
    } else {
      if (approval.cursor === now || (approval.cursor > now && approval.cursor - now <= CLOCK_CORRECTION_MS)) return
      for (const schedule of file.definition!.triggers) {
        if (!('schedule' in schedule)) continue
        const at = due(schedule, approval.cursor, now)
        if (at === undefined) continue
        trigger = { ...schedule, scheduledAt: new Date(at).toISOString() }
        break
      }
      approval.cursor = now
    }
    // Compares with what was read, inside the transaction that inserts the run:
    // turning the workflow off meanwhile, or another claim, leaves no run.
    const save = () => getDb().update(table).set({ state: JSON.stringify(approval) })
      .where(and(key(path, file.id), eq(table.state, previous))).run().changes > 0
    if (!trigger) {
      if (JSON.stringify(approval) !== previous) save()
      return
    }
    delete approval.error
    try {
      this.engine.start(path, file, { ...trigger, parentSessionId: approval.parentSessionId }, approval.inputs, () => {
        if (!save()) throw new Error(t('errors.workflows.changedSinceReview'))
      })
    } catch (error) {
      approval.error = messageOf(error)
      save()
    }
  }
}
