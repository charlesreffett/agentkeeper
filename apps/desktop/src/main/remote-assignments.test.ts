import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RemoteOutbound, RemoteReply } from '../shared/remote-assignment'
import { getRawSqlite, initDb } from './db'
import { exchangeRemote } from './peers'
import {
  cancelRemoteAssignment, remoteAssignment, restoreRemoteAssignments,
  startRemoteAssignment, startRemotePolling, stopRemotePolling,
} from './remote-assignments'
import { configureRuntimeEnvironment } from './runtime/environment'
import {
  getAssignment, interruptRunningAssignments, onAssignmentResult, queueAssignment,
  requeueUnstartedAssignment,
} from './session-assignments'

vi.mock('./peers', () => ({ exchangeRemote: vi.fn() }))

const exchange = vi.mocked(exchangeRemote)
const result = vi.fn()
const entry: RemoteOutbound = {
  linkId: 'link',
  peer: { peerId: 'destination', owner: 'owner', host: 'server', profile: 'default' },
  dispatch: {
    id: 'first', parentSessionId: 'parent', workerSessionId: 'worker', followUp: false,
    title: 'Inspect', assignment: 'Check the clone', projectId: 'project', revision: 'a'.repeat(40),
    harnessId: 'stub', permissionMode: 'full', isolation: 'shared', allowDelegation: false, route: ['origin'],
  },
}
const reply = (status: RemoteReply['status'], id = 'first'): RemoteReply => ({
  id, workerSessionId: 'worker', status, result: status === 'completed' ? 'Verified' : null,
})
const requests = () => exchange.mock.calls.map(([, request]) => request.kind)
const tick = () => vi.advanceTimersByTimeAsync(3_000)
let dir: string

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'agentkeeper-outbound-'))
  configureRuntimeEnvironment({ paths: { userData: dir, temp: dir }, info: { version: 'test', packaged: false } })
  await initDb(dir, 'test')
  getRawSqlite().exec("INSERT INTO sessions (local_id, started_at, last_activity_at) VALUES ('parent', 1, 1)")
  queueAssignment('first', 'parent', 'worker')
  onAssignmentResult(result)
  exchange.mockReset().mockRejectedValue(new Error('offline'))
  vi.useFakeTimers()
  startRemotePolling()
})

afterEach(() => {
  stopRemotePolling()
  vi.useRealTimers()
  onAssignmentResult(() => {})
  getRawSqlite().close()
  rmSync(dir, { recursive: true, force: true })
})

async function restart() {
  stopRemotePolling()
  interruptRunningAssignments(restoreRemoteAssignments())
  startRemotePolling()
  await vi.advanceTimersByTimeAsync(0)
}

it('reconciles a lost reply, preserves remote rows and retries only the ack after a durable result', async () => {
  queueAssignment('local', 'parent', 'local-worker')
  await startRemoteAssignment(entry)
  expect(getAssignment('first')?.status).toBe('queued')
  exchange.mockResolvedValueOnce(reply('running'))
  await restart()
  expect(getAssignment('local')?.status).toBe('interrupted')
  expect(getAssignment('first')?.status).toBe('running')
  expect(remoteAssignment('first')).toEqual(entry)
  let beforeAck
  exchange.mockResolvedValueOnce(reply('completed')).mockImplementationOnce(async () => {
    beforeAck = getAssignment('first')
    throw new Error('lost ack')
  })
  await restart()
  expect(beforeAck).toMatchObject({ status: 'completed', result: 'Verified', delivery: 'pending' })
  exchange.mockResolvedValueOnce(reply('completed'))
  await restart()
  await tick()
  expect(requests()).toEqual(['dispatch', 'status', 'status', 'ack', 'ack'])
  expect(result.mock.calls).toEqual([['parent']])
})

it('resends the original dispatch only on a confirmed miss before acceptance', async () => {
  await startRemoteAssignment(entry)
  exchange.mockResolvedValueOnce(reply('unknown')).mockResolvedValueOnce(reply('queued'))
  await tick()
  expect(exchange.mock.calls[2]).toEqual(['link', { kind: 'dispatch', dispatch: entry.dispatch }])
  exchange.mockResolvedValueOnce(reply('unknown')).mockResolvedValueOnce(reply('completed', 'wrong-id'))
    .mockResolvedValueOnce({ ...reply('completed'), workerSessionId: 'wrong-worker' })
  await restart()
  await tick()
  await tick()
  expect(requests()).toEqual(['dispatch', 'status', 'dispatch', 'status', 'status', 'status'])
  expect(getAssignment('first')?.status).toBe('queued')
  expect(result).not.toHaveBeenCalled()
})

it('serializes cancellation behind dispatch and persists the request until confirmed', async () => {
  let finish!: (reply: RemoteReply) => void
  exchange.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const send = startRemoteAssignment(entry)
  const cancel = cancelRemoteAssignment('first')
  await tick()
  expect(requests()).toEqual(['dispatch'])
  finish(reply('running'))
  await Promise.all([send, cancel])
  expect(getAssignment('first')?.status).toBe('running')
  exchange.mockResolvedValueOnce(reply('unknown'))
  await restart()
  expect(getAssignment('first')?.status).toBe('running')
  exchange.mockResolvedValue(reply('interrupted'))
  await tick()
  expect(getAssignment('first')?.status).toBe('interrupted')
  expect(requests()).toEqual(['dispatch', 'cancel', 'cancel', 'cancel', 'ack'])
})

it('preserves worker identity across retries and follow-ups and ignores stale responses after shutdown', async () => {
  exchange.mockResolvedValue(reply('not_started'))
  await startRemoteAssignment(entry)
  vi.setSystemTime(getAssignment('first')!.createdAt)
  expect(requeueUnstartedAssignment('first', 'worker')).toBe(true)
  expect(remoteAssignment('first')).toBeUndefined()
  exchange.mockResolvedValue(reply('completed'))
  await startRemoteAssignment(entry)
  expect(getAssignment('first')?.status).toBe('completed')
  queueAssignment('next', 'parent', 'worker')
  const next = { ...entry, dispatch: { ...entry.dispatch, id: 'next', followUp: true, assignment: 'Follow up' } }
  exchange.mockResolvedValue(reply('completed', 'next'))
  const send = startRemoteAssignment(next)
  stopRemotePolling()
  await send
  expect(getAssignment('next')?.status).toBe('queued')
  await restart()
  expect(getAssignment('next')?.status).toBe('completed')
  expect(remoteAssignment('next')).toEqual(next)
  expect(requests()).toEqual(['dispatch', 'ack', 'dispatch', 'ack', 'dispatch', 'status', 'ack'])
})

it('does not redispatch orphaned work after the parent is deleted', async () => {
  await startRemoteAssignment(entry)
  getRawSqlite().exec("DELETE FROM sessions WHERE local_id = 'parent'")
  exchange.mockResolvedValue(reply('interrupted'))
  await restart()
  await restart()
  expect(requests()).toEqual(['dispatch', 'cancel', 'ack'])
  expect(remoteAssignment('first')).toBeUndefined()
})

it('never retries dispatch after cancellation and keeps a completion that won the race', async () => {
  await startRemoteAssignment(entry)
  await cancelRemoteAssignment('first')
  exchange.mockResolvedValueOnce(reply('unknown'))
  await restart()
  expect(getAssignment('first')?.status).toBe('queued')
  exchange.mockResolvedValue(reply('completed'))
  await tick()
  expect(getAssignment('first')).toMatchObject({ status: 'completed', result: 'Verified' })
  expect(requests()).toEqual(['dispatch', 'cancel', 'cancel', 'cancel', 'ack'])
})
