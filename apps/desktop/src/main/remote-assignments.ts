import fs from 'node:fs'
import path from 'node:path'
import type { RemoteCode, RemoteOutbound, RemoteRequest, ReturnedCode } from '../shared/remote-assignment'
import { writeFileAtomic } from './atomic-file'
import { assignmentRef, fileSize, importBundle, writeChunk } from './git-bundles'
import { exchangeGit, exchangeRemote } from './peers'
import { runtimePaths } from './runtime/environment'
import { announceAssignment, getAssignment, updateAssignment, type SessionAssignment } from './session-assignments'

interface OutboundRecord {
  entry: RemoteOutbound
  createdAt: number
  phase: 'sending' | 'accepted' | 'cancel' | 'acknowledged'
  code?: Omit<ReturnedCode, 'ref'> & { sha256?: string }
}

const records = new Map<string, OutboundRecord>()
const pending = new Set<OutboundRecord>()
const inFlight = new Map<OutboundRecord, Promise<void>>()
// Reports whose commits are on their way. The parent is woken once for both,
// unless the link drops, in which case the report goes out alone.
const held = new Set<string>()
let timer: NodeJS.Timeout | undefined

function directory(): string {
  return path.join(runtimePaths().userData, 'runtime', 'remote-assignments')
}

function file(id: string): string {
  return path.join(directory(), `${encodeURIComponent(id)}.json`)
}

function bundleFile(id: string): string {
  return path.join(directory(), `${encodeURIComponent(id)}.bundle`)
}

function save(record: OutboundRecord, phase: OutboundRecord['phase'], code = record.code): void {
  writeFileAtomic(file(record.entry.dispatch.id), JSON.stringify({ ...record, phase, code }))
  record.phase = phase
  record.code = code
  if (phase === 'acknowledged') pending.delete(record)
}

function release(record: OutboundRecord, news = false): void {
  const { id } = record.entry.dispatch
  if ((held.delete(id) || news) && pending.has(record)) announceAssignment(id, news)
}

/** True while a finished assignment's commits are still arriving. */
export function awaitingCode(id: string): boolean {
  return held.has(id)
}

export function returnedCode(id: string): ReturnedCode | undefined {
  const code = remoteAssignment(id) && records.get(id)?.code
  if (!code) return
  const { sha256: _, ...view } = code
  return { ...view, ...(code.state === 'ready' && { ref: assignmentRef(id) }) }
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
  held.clear()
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
  let request: RemoteRequest = row && !active(row)
    ? { kind: record.code?.state === 'transferring' ? 'status' : 'ack', ...ref }
    : record.phase === 'cancel' ? { kind: 'cancel', ...ref }
    : initial ? { kind: 'dispatch', dispatch } : { kind: 'status', ...ref }

  while (pending.has(record)) {
    // A timeout, revocation or mismatched response is never a result.
    const reply = await exchangeRemote(linkId, request).catch(() => undefined)
    if (!pending.has(record)) return
    if (!reply || reply.id !== id || reply.workerSessionId !== workerSessionId) return release(record)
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
      release(record)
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
    // Note that code is expected first, or a crash in between would lose it.
    const expected = current && (reply.code ?? (record.code?.state === 'transferring' ? 'failed' : undefined))
    if (expected) {
      if (!record.code) save(record, record.phase, { state: 'transferring' })
      if (active(current)) held.add(id)
    }
    if (current && active(current) && !updateAssignment(id, workerSessionId, reply.status, reply.result)) return
    if (expected === 'pending') return
    if (expected && record.code?.state === 'transferring') {
      try {
        const code = expected === 'failed' ? { state: 'failed' as const } : await receiveCode(record, expected)
        if (!pending.has(record)) return
        save(record, record.phase, code)
        release(record, code.state !== 'none')
      } catch {
        // The link dropped. The next poll resumes at the bytes already here.
        return release(record)
      }
    }
    request = { kind: 'ack', ...ref }
  }
}

async function receiveCode(record: OutboundRecord, offer: RemoteCode): Promise<NonNullable<OutboundRecord['code']>> {
  const { linkId, projectPath, dispatch: { id, workerSessionId, attemptId, revision } } = record.entry
  const { base, head, dirty, size, sha256 } = offer
  if (base !== revision) return { state: 'failed' }
  if (head === base) return { state: 'none', dirty }
  const target = bundleFile(id)
  if (record.code?.sha256 !== sha256) fs.rmSync(target, { force: true })
  save(record, record.phase, { state: 'transferring', base, head, dirty, sha256 })
  try {
    for (let offset = await fileSize(target); offset < size;) {
      const reply = await exchangeGit(linkId, { kind: 'download', id, workerSessionId, ...(attemptId && { attemptId }), offset })
      if (!pending.has(record)) throw new Error('Stopped') // i18n-ignore: internal
      const data = Buffer.from(reply.data ?? '', 'base64')
      if (reply.error || !data.length || offset + data.length > size) return { state: 'failed', dirty }
      await writeChunk(target, offset, data)
      offset += data.length
    }
  } catch (error) {
    if (pending.has(record)) console.warn('[remote-assignments] code transfer interrupted')
    throw error
  }
  try {
    const commits = await importBundle(projectPath, target, { base, head, sha256 }, assignmentRef(id))
    return { state: 'ready', base, head, commits, dirty }
  } catch (error) {
    console.error('[remote-assignments] could not import returned commits', error)
    return { state: 'failed', dirty }
  } finally {
    fs.rmSync(target, { force: true })
  }
}
