import fs from 'node:fs'
import path from 'node:path'
import type { RemoteOutbound, RemoteRequest } from '../shared/remote-assignment'
import { writeFileAtomic } from './atomic-file'
import { exchangeRemote } from './peers'
import { runtimePaths } from './runtime/environment'
import { getAssignment, updateAssignment, type SessionAssignment } from './session-assignments'

interface OutboundRecord {
  entry: RemoteOutbound
  createdAt: number
  phase: 'sending' | 'accepted' | 'cancel' | 'acknowledged'
}

const records = new Map<string, OutboundRecord>()
const pending = new Set<OutboundRecord>()
const inFlight = new Map<OutboundRecord, Promise<void>>()
let timer: NodeJS.Timeout | undefined

function directory(): string {
  return path.join(runtimePaths().userData, 'runtime', 'remote-assignments')
}

function file(id: string): string {
  return path.join(directory(), `${encodeURIComponent(id)}.json`)
}

function save(record: OutboundRecord, phase: OutboundRecord['phase']): void {
  writeFileAtomic(file(record.entry.dispatch.id), JSON.stringify({ ...record, phase }))
  record.phase = phase
  if (phase === 'acknowledged') pending.delete(record)
}

function matches(record: OutboundRecord, row: SessionAssignment): boolean {
  const { parentSessionId, workerSessionId } = record.entry.dispatch
  return row.parentSessionId === parentSessionId && row.workerSessionId === workerSessionId && row.createdAt === record.createdAt
}

function active(row: SessionAssignment): boolean {
  return row.status === 'queued' || row.status === 'running'
}

export function remoteChildrenByParent() {
  const children = new Map<string, { assignmentId: string; workerId: string; host: string }[]>()
  for (const { entry: { dispatch, peer } } of records.values()) {
    const group = children.get(dispatch.parentSessionId) ?? []
    group.push({ assignmentId: dispatch.id, workerId: dispatch.workerSessionId, host: peer.host })
    children.set(dispatch.parentSessionId, group)
  }
  return children
}

export function remoteAssignment(id: string): RemoteOutbound | undefined {
  const record = records.get(id)
  if (!record) return
  const row = getAssignment(id)
  return row && matches(record, row) ? record.entry : undefined
}

/** Load before local restart recovery, but defer network activity until peers
 *  and the parent result listener are ready. */
export function restoreRemoteAssignments(): string[] {
  const ids: string[] = []
  if (!fs.existsSync(directory())) return ids
  for (const name of fs.readdirSync(directory())) {
    if (!name.endsWith('.json')) continue
    const record: OutboundRecord = JSON.parse(fs.readFileSync(path.join(directory(), name), 'utf8'))
    const { id } = record.entry.dispatch
    const row = getAssignment(id)
    if (path.basename(file(id)) !== name) continue
    if (row ? !matches(record, row) : record.phase === 'acknowledged') {
      fs.rmSync(file(id))
      continue
    }
    records.set(id, record)
    if (record.phase !== 'acknowledged') pending.add(record)
    if (row && active(row)) ids.push(id)
  }
  return ids
}

export function startRemotePolling(): void {
  if (timer) return
  const poll = () => {
    for (const record of pending) void reconcile(record)
  }
  timer = setInterval(poll, 3_000).unref()
  poll()
}

export function stopRemotePolling(): void {
  clearInterval(timer)
  timer = undefined
  records.clear()
  pending.clear()
  inFlight.clear()
}

export async function startRemoteAssignment(entry: RemoteOutbound): Promise<void> {
  const { id } = entry.dispatch
  const row = getAssignment(id)
  if (!row || !active(row)) return
  const previous = records.get(id)
  if (previous && matches(previous, row)) return reconcile(previous)
  const record: OutboundRecord = { entry, createdAt: row.createdAt, phase: 'sending' }
  if (!matches(record, row)) return
  // Never put a dispatch on the wire before we can recover its exact request.
  save(record, 'sending')
  if (previous) pending.delete(previous)
  records.set(id, record)
  pending.add(record)
  await reconcile(record, true)
}

export async function cancelRemoteAssignment(id: string): Promise<void> {
  const record = records.get(id)
  if (!record || !pending.has(record)) return
  const row = getAssignment(id)
  if (row && (!matches(record, row) || !active(row))) return
  save(record, 'cancel')
  // Serialize behind any dispatch already on the wire. An offline cancellation
  // remains outstanding until a terminal response arrives.
  await inFlight.get(record)
  await reconcile(record)
}

function reconcile(record: OutboundRecord, initial = false): Promise<void> {
  if (!pending.has(record)) return Promise.resolve()
  const running = inFlight.get(record)
  if (running) return running
  const task = sync(record, initial)
    .catch(() => console.error('[remote-assignments] reconciliation failed'))
    .finally(() => inFlight.delete(record))
  inFlight.set(record, task)
  return task
}

async function sync(record: OutboundRecord, initial: boolean): Promise<void> {
  const { linkId, dispatch } = record.entry
  const { id, workerSessionId } = dispatch
  const ref = { id, workerSessionId, ...(dispatch.attemptId && { attemptId: dispatch.attemptId }) }
  const row = getAssignment(id)
  if (row && !matches(record, row)) {
    pending.delete(record)
    return
  }
  // Deleting the parent cascades to its assignment rows. Never launch a
  // worker for a missing parent, even after a crash during dispatch.
  if (!row && record.phase !== 'cancel') save(record, 'cancel')
  let request: RemoteRequest = row && !active(row) ? { kind: 'ack', ...ref }
    : record.phase === 'cancel' ? { kind: 'cancel', ...ref }
    : initial ? { kind: 'dispatch', dispatch } : { kind: 'status', ...ref }

  while (pending.has(record)) {
    // A timeout, revocation or mismatched response is never a result.
    const reply = await exchangeRemote(linkId, request).catch(() => undefined)
    if (!pending.has(record) || !reply || reply.id !== id || reply.workerSessionId !== workerSessionId) return
    const current = getAssignment(id)
    if (current && !matches(record, current)) return
    if (request.kind === 'ack') {
      // A preflight rejection may never have created a destination row.
      if (reply.status === 'unknown' && current?.status !== 'not_started') return
      if (reply.status === 'queued' || reply.status === 'running') return
      save(record, 'acknowledged')
      return
    }
    if (reply.status === 'unknown') {
      // Only retry an unconfirmed send, after an explicit negative lookup.
      if (request.kind !== 'status' || record.phase !== 'sending' || !current || !active(current)) return
      request = { kind: 'dispatch', dispatch }
      continue
    }
    if (record.phase === 'sending') save(record, 'accepted')
    if (reply.status === 'queued' || reply.status === 'running') {
      if (reply.status === 'running' && current?.status === 'queued') updateAssignment(id, workerSessionId, 'running')
      return
    }
    // Persist the result through the same delivery mechanism as local workers
    // before releasing the destination's copy. A restart can repeat the ack.
    if (current && !updateAssignment(id, workerSessionId, reply.status, reply.result)) return
    request = { kind: 'ack', ...ref }
  }
}
