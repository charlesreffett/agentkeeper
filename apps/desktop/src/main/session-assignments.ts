import { and, eq, inArray, or, notExists, notInArray, sql } from 'drizzle-orm'
import { getDb } from './db'
import { queuedMessages, sessionAssignments } from './db/schema'

export type SessionAssignment = typeof sessionAssignments.$inferSelect
let resultListener: (parentId: string) => void = () => {}

export function onAssignmentResult(listener: (parentId: string) => void): void { resultListener = listener }

const pendingStatuses: SessionAssignment['status'][] = ['queued', 'running']

export function listAssignments(parentId: string): SessionAssignment[] {
  return getDb().select().from(sessionAssignments).where(eq(sessionAssignments.parentSessionId, parentId))
    .orderBy(sessionAssignments.createdAt).all()
}

export function getAssignment(id: string): SessionAssignment | undefined {
  return getDb().select().from(sessionAssignments).where(eq(sessionAssignments.id, id)).get()
}

export function queueAssignment(id: string, parentSessionId: string, workerSessionId: string): void {
  getDb().insert(sessionAssignments).values({ id, parentSessionId, workerSessionId, createdAt: Date.now(), status: 'queued' }).run()
}

/** Reopens an assignment whose worker never started. Any other status means the
 *  work may have run, so the row is left alone and false is returned. */
export function requeueUnstartedAssignment(id: string, workerSessionId: string): boolean {
  return getDb().update(sessionAssignments)
    // Remote attempts use createdAt to reject stale replies, including
    // same-millisecond retries on the same worker.
    .set({ workerSessionId, status: 'queued', result: null, delivery: 'pending',
      createdAt: sql`max(${sessionAssignments.createdAt} + 1, ${Date.now()})` })
    .where(and(eq(sessionAssignments.id, id), eq(sessionAssignments.status, 'not_started')))
    .run().changes === 1
}

export function updateAssignment(
  id: string | undefined,
  workerSessionId: string,
  status: SessionAssignment['status'],
  result: string | null = null,
): boolean {
  if (!id) return false
  const changed = getDb().update(sessionAssignments).set({ status, result }).where(and(
    eq(sessionAssignments.id, id),
    eq(sessionAssignments.workerSessionId, workerSessionId),
    inArray(sessionAssignments.status, pendingStatuses),
  )).run().changes === 1
  if (changed && !pendingStatuses.includes(status)) resultListener(getAssignment(id)!.parentSessionId)
  return changed
}

/** Wakes the parent again. With `news`, also when it already has the report. */
export function announceAssignment(id: string, news: boolean): void {
  if (news) getDb().update(sessionAssignments).set({ delivery: 'pending' }).where(and(
    eq(sessionAssignments.id, id), inArray(sessionAssignments.delivery, ['collected', 'dispatched']),
  )).run()
  const row = getAssignment(id)
  if (row) resultListener(row.parentSessionId)
}

export function markAssignmentDelivery(parentId: string, ids: string[], delivery: SessionAssignment['delivery']): void {
  if (!ids.length) return
  getDb().update(sessionAssignments).set({ delivery }).where(and(
    eq(sessionAssignments.parentSessionId, parentId), inArray(sessionAssignments.id, ids),
    eq(sessionAssignments.delivery, 'pending'),
  )).run()
}

/** A remote worker can outlive this runtime. Only its destination can say
 *  whether the assignment was interrupted. */
export function interruptRunningAssignments(remoteIds: string[] = []): void {
  getDb().update(sessionAssignments).set({
    status: 'interrupted', result: 'AgentKeeper restarted while the assignment was running. Inspect the worker chat before retrying.',
  }).where(and(
    remoteIds.length ? notInArray(sessionAssignments.id, remoteIds) : undefined,
    or(
      eq(sessionAssignments.status, 'running'),
      and(eq(sessionAssignments.status, 'queued'), notExists(
        getDb().select({ id: queuedMessages.id }).from(queuedMessages).where(eq(queuedMessages.id, sessionAssignments.id)),
      )),
    ),
  )).run()
}
