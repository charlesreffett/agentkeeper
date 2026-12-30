import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RemoteOutbound, RemoteReply } from '../shared/remote-assignment'
import { getRawSqlite, initDb } from './db'
import { bundleCommits } from './git-bundles'
import { exchangeGit, exchangeRemote } from './peers'
import {
  awaitingCode, cancelRemoteAssignment, remoteAssignment, returnedCode, restoreRemoteAssignments,
  startRemoteAssignment, startRemotePolling, stopRemotePolling,
} from './remote-assignments'
import { configureRuntimeEnvironment } from './runtime/environment'
import {
  getAssignment, interruptRunningAssignments, onAssignmentResult, queueAssignment,
  markAssignmentDelivery, requeueUnstartedAssignment,
} from './session-assignments'

vi.mock('./peers', () => ({ exchangeRemote: vi.fn(), exchangeGit: vi.fn() }))

const exchange = vi.mocked(exchangeRemote)
const result = vi.fn()
const entry: RemoteOutbound = {
  linkId: 'link', projectPath: '',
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

describe('returned commits', () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { encoding: 'utf8' }).trim()

  // Real Git needs real I/O, which fake timers do not advance.
  async function worker() {
    vi.useRealTimers()
    stopRemotePolling()
    const [project, clone] = [join(dir, 'project'), join(dir, 'clone')]
    git(dir, 'init', '-q', '-b', 'main', project)
    git(project, 'commit', '-q', '--allow-empty', '-m', 'initial')
    git(dir, 'clone', '-q', project, clone)
    const base = git(clone, 'rev-parse', 'HEAD')
    writeFileSync(join(clone, 'result.txt'), 'made elsewhere')
    git(clone, 'add', '.')
    git(clone, 'commit', '-q', '-m', 'work')
    const bundle = join(dir, 'worker.bundle')
    const code = await bundleCommits(clone, base, bundle)
    const outbound = { ...entry, projectPath: project, dispatch: { ...entry.dispatch, revision: base, isolation: 'worktree' as const } }
    const bytes = readFileSync(bundle)
    // Small pieces, so a transfer takes several requests.
    const serve = async (_: string, request: { id: string; offset?: number }) => ({
      id: request.id, data: bytes.subarray(request.offset, request.offset! + 100).toString('base64'),
    })
    return { project, clone, code, outbound, serve }
  }
  const download = vi.mocked(exchangeGit)
  beforeEach(() => { download.mockReset() })

  it('holds the wake-up until the commits are here, then leaves the checkout alone', async () => {
    const { project, code, outbound, serve } = await worker()
    download.mockImplementation(async (link, request) => {
      expect(getAssignment('first')?.status).toBe('completed')
      expect(awaitingCode('first')).toBe(true)
      return serve(link, request as never)
    })
    exchange.mockResolvedValue({ ...reply('completed'), code })
    await startRemoteAssignment(outbound)
    expect(requests()).toEqual(['dispatch', 'ack'])
    expect(awaitingCode('first')).toBe(false)
    const returned = returnedCode('first')!
    expect(returned).toEqual({ state: 'ready', ref: 'refs/agentkeeper/assignments/first', base: code.base, head: code.head, commits: 1, dirty: false })
    expect(git(project, 'show', `${returned.ref}:result.txt`)).toBe('made elsewhere')
    expect(git(project, 'rev-parse', 'HEAD')).toBe(code.base)
    expect(git(project, 'status', '--porcelain')).toBe('')
    expect(git(project, 'branch', '--format=%(refname:short)')).toBe('main')
  })

  it('reports without the commits when the link drops, then resumes and wakes the parent again', async () => {
    const { code, outbound, serve } = await worker()
    download.mockImplementationOnce(serve as never).mockRejectedValueOnce(new Error('offline')).mockImplementation(serve as never)
    exchange.mockResolvedValue({ ...reply('completed'), code })
    await startRemoteAssignment(outbound)
    expect(requests()).toEqual(['dispatch'])
    expect(returnedCode('first')?.state).toBe('transferring')
    expect(awaitingCode('first')).toBe(false)
    markAssignmentDelivery('parent', ['first'], 'dispatched')
    result.mockClear()
    stopRemotePolling()
    restoreRemoteAssignments()
    startRemotePolling()
    await vi.waitFor(() => expect(requests()).toEqual(['dispatch', 'status', 'ack']), 5_000)
    expect(download.mock.calls.map(([, request]) => (request as { offset: number }).offset).slice(0, 3)).toEqual([0, 100, 100])
    expect(returnedCode('first')?.state).toBe('ready')
    expect(getAssignment('first')?.delivery).toBe('pending')
    expect(result).toHaveBeenCalledWith('parent')
  })

  it('imports once when the acknowledgement is lost', async () => {
    const { code, outbound, serve } = await worker()
    download.mockImplementation(serve as never)
    exchange.mockResolvedValueOnce({ ...reply('completed'), code }).mockRejectedValueOnce(new Error('lost ack'))
    await startRemoteAssignment(outbound)
    const transfers = download.mock.calls.length
    exchange.mockResolvedValue({ ...reply('completed') })
    stopRemotePolling()
    restoreRemoteAssignments()
    startRemotePolling()
    await vi.waitFor(() => expect(requests()).toEqual(['dispatch', 'ack', 'ack']), 5_000)
    expect(download).toHaveBeenCalledTimes(transfers)
    expect(returnedCode('first')?.state).toBe('ready')
  })

  it.each(['digest', 'base'])('refuses commits with the wrong %s but keeps the report', async field => {
    const { project, code, outbound, serve } = await worker()
    download.mockImplementation(serve as never)
    const wrong = field === 'digest' ? { sha256: '0'.repeat(64) } : { base: code.head }
    exchange.mockResolvedValue({ ...reply('completed'), code: { ...code, ...wrong } })
    await startRemoteAssignment(outbound)
    expect(returnedCode('first')?.state).toBe('failed')
    expect(getAssignment('first')).toMatchObject({ status: 'completed', result: 'Verified' })
    expect(git(project, 'for-each-ref', 'refs/agentkeeper')).toBe('')
  })
})
