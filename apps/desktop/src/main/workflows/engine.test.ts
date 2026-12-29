import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { getRawSqlite, initDb } from '../db'
import { parseWorkflow } from './definitions'
import { WorkflowEngine, type WorkflowPrecheck } from './engine'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))

let directory: string
beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'agentkeeper-workflow-engine-'))
  await initDb(directory, 'test')
  getRawSqlite().exec("INSERT INTO projects (path, name, last_opened_at) VALUES ('/project', 'Test', 1)")
})
afterAll(async () => {
  getRawSqlite().close()
  await fs.rm(directory, { recursive: true, force: true })
})

const definition = parseWorkflow(`---
name: Test workflow
triggers:
  - manual: true
steps:
  - id: first
    type: action
    with: {}
  - id: second
    type: action
    with:
      previous: '\${{ steps.first.output }}'
---
`, { id: 'test', path: 'test.md', scope: 'project' })

it('checkpoints sequential outputs and retries from the failed step', async () => {
  const calls: string[] = []
  let fail = true
  const engine = new WorkflowEngine(async ({ step, parameters }) => {
    calls.push(step.id)
    if (step.id === 'first') return 42
    expect(parameters.previous).toBe(42)
    if (fail) throw new Error('test error')
    return 'done'
  })
  const id = engine.start('/project', definition, { manual: true }, {})
  await vi.waitFor(() => expect(engine.get(id)?.status).toBe('failed'))
  fail = false
  await engine.retryFromStep(id, 'second')
  expect(engine.get(id)).toMatchObject({ status: 'succeeded', planId: expect.any(String) })
  expect(calls).toEqual(['first', 'second', 'second'])
  expect(engine.attempts(id).filter((attempt) => attempt.stepId === 'second')).toMatchObject([
    { attempt: 2, status: 'succeeded', superseded: false },
    { attempt: 1, status: 'failed', error: 'test error', superseded: true },
  ])
})

it('blocks an interrupted non-idempotent attempt on recovery', async () => {
  const raw = getRawSqlite()
  raw.prepare(`INSERT INTO workflow_runs (id, project_path, project_identity, workflow_id, definition_hash, definition, trigger, inputs, status)
    VALUES ('interrupted', '/project', '/project', 'test', ?, ?, '{}', '{}', 'running')`)
    .run(definition.hash, JSON.stringify(definition.definition))
  raw.exec(`INSERT INTO workflow_steps (run_id, step_id, attempt, status, started_at)
    VALUES ('interrupted', 'first', 1, 'running', 1)`)
  raw.prepare("UPDATE workflow_runs SET owner_pid = ?, owner_started_at = 'previous process' WHERE id = 'interrupted'").run(process.pid)
  const executor = vi.fn()
  const engine = new WorkflowEngine(executor)
  await engine.recover()
  expect(executor).not.toHaveBeenCalled()
  expect(engine.get('interrupted')?.status).toBe('failed')
  expect(engine.attempts('interrupted')[0]).toMatchObject({ status: 'failed', error: 'interrupted' })
})

it('checkpoints a waiting attempt as running before reentering its executor', async () => {
  const raw = getRawSqlite()
  raw.prepare(`INSERT INTO workflow_runs (id, project_path, project_identity, workflow_id, definition_hash, definition, trigger, inputs, status)
    VALUES ('waiting-test', '/project', '/project', 'test', ?, ?, '{}', '{}', 'waiting')`)
    .run(definition.hash, JSON.stringify(definition.definition))
  raw.exec(`INSERT INTO workflow_steps (run_id, step_id, attempt, status, output, started_at)
    VALUES ('waiting-test', 'first', 1, 'waiting', '"checkpoint"', 1)`)
  const seen: unknown[] = []
  const engine = new WorkflowEngine(async ({ run, step, checkpoint }) => {
    if (step.id === 'first') seen.push(engine.attempts(run.id)[0]?.status, checkpoint)
    return 42
  })
  await engine.resume('waiting-test')
  expect(seen).toEqual(['running', 'checkpoint'])
})

it('rejects retry while a newer run is active and preserves failed checkpoints', async () => {
  const file = { ...definition, id: 'overlap-test' }
  const engine = new WorkflowEngine(async () => { throw new Error('Test failure') })
  const id = engine.start('/project', file, { manual: true }, {})
  await vi.waitFor(() => expect(engine.get(id)?.status).toBe('failed'))
  const newer = new WorkflowEngine(({ signal }) => new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })))
  const active = newer.start('/project', file, { manual: true }, {})
  try {
    await vi.waitFor(() => expect(newer.attempts(active)[0]?.status).toBe('running'))
    await expect(engine.retryFromStep(id, 'first')).rejects.toThrow('active run')
    expect(engine.attempts(id)[0]?.error).toBe('Test failure')
  } finally {
    newer.cancel(active)
  }
})

it('fails on timeout and blocks replacement execution until the executor settles', async () => {
  const file = parseWorkflow(definition.source.replace('type: action', 'type: action\n    timeoutSec: 0.05'),
    { ...definition, id: 'timeout-test' })
  let settle: (value: unknown) => void = () => {}
  const engine = new WorkflowEngine(() => new Promise((resolve) => { settle = resolve }))
  const id = engine.start('/project', file, { manual: true }, {})
  try {
    await vi.waitFor(() => expect(engine.get(id)?.status).toBe('failed'), { timeout: 500 })
    expect(engine.attempts(id)[0]?.error).toMatch(/timeout/i)
    expect(() => engine.start('/project', file, { manual: true }, {})).toThrow('still stopping')
    await expect(engine.retryFromStep(id, 'first')).rejects.toThrow()
  } finally {
    settle(null)
  }
})

it('rejects inputs that cannot be persisted as JSON', () => {
  const file = parseWorkflow(definition.source.replace('steps:', `inputs:
  type: object
  properties:
    count: { type: number }
    options: { type: object }
steps:`), { ...definition, id: 'input-test' })
  const engine = new WorkflowEngine(vi.fn())
  expect(() => engine.start('/project', file, { manual: true }, { count: Infinity })).toThrow()
  expect(() => engine.start('/project', file, { manual: true }, { options: { counts: [NaN] } })).toThrow()
  expect(() => engine.start('/project', file, { manual: true }, { options: { counts: [undefined] } })).toThrow()
})

it('keeps another engine from resuming a live waiting run', async () => {
  const file = { ...definition, id: 'ownership-test' }
  let release: (value: unknown) => void = () => {}
  const primary = new WorkflowEngine(async ({ step, wait }) => {
    if (step.id !== 'first') return
    wait({ pending: true })
    return new Promise((resolve) => { release = resolve })
  })
  const id = primary.start('/project', file, { manual: true }, {})
  const execute = vi.fn()
  try {
    await vi.waitFor(() => expect(primary.get(id)?.status).toBe('waiting'))
    const other = new WorkflowEngine(execute)
    await other.resume(id)
    expect(other.cancel(id)).toBe(false)
    expect(primary.get(id)?.status).toBe('waiting')
    expect(execute).not.toHaveBeenCalled()
  } finally {
    release(42)
    await vi.waitFor(() => expect(primary.get(id)?.status).toBe('succeeded'))
  }
})

it('uses one workflow identity for a project and its symlink', async () => {
  const alias = path.join(directory, 'alias')
  await fs.symlink(directory, alias, 'junction')
  getRawSqlite().prepare('INSERT INTO projects (path, name, last_opened_at) VALUES (?, ?, 1)').run(directory, 'Project')
  const file = { ...definition, id: 'alias-test' }
  const engine = new WorkflowEngine(({ signal }) => new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })))
  const id = engine.start(directory, file, { manual: true }, {})
  try {
    expect(() => engine.start(alias, file, { manual: true }, {})).toThrow('active run')
  } finally {
    engine.cancel(id)
  }
})

it('persists a gate across recovery and accepts only one decision for its attempt', async () => {
  const gate = parseWorkflow(`---
name: Approval
triggers:
  - manual: true
steps:
  - id: approval
    type: gate
    with:
      prompt: Inspect the evidence before continuing
  - id: next
    type: action
    with: {}
---
`, { id: 'approval', path: 'approval.md', scope: 'project' })
  const raw = getRawSqlite()
  raw.prepare(`INSERT INTO workflow_runs (id, project_path, project_identity, workflow_id, definition_hash, definition, trigger, inputs, status) VALUES (?, '/project', '/project', ?, ?, ?, '{}', '{}', 'waiting')`).run('gate-recovery', gate.id, gate.hash, JSON.stringify(gate.definition))
  raw.prepare(`INSERT INTO workflow_steps (run_id, step_id, attempt, status, output, started_at) VALUES ('gate-recovery', 'approval', 1, 'waiting', '{}', 1)`).run()
  let calls = 0
  const engine = new WorkflowEngine(async () => { calls++; return { artifact: 'saved' } })
  expect(engine.decideGate('gate-recovery', 'approval', 2, true)).toBe(false)
  expect(engine.decideGate('gate-recovery', 'approval', 1, true)).toBe(true)
  expect(engine.decideGate('gate-recovery', 'approval', 1, true)).toBe(false)
  await engine.resume('gate-recovery')
  await engine.resume('gate-recovery')
  expect(engine.get('gate-recovery')?.status).toBe('succeeded')
  expect(calls).toBe(1)
  expect(JSON.parse(engine.attempts('gate-recovery').find(step => step.stepId === 'approval')!.output!).decision).toBe(true)
})

it('a rejected gate does not execute dependent steps', async () => {
  const gate = parseWorkflow(`---
name: Reject
triggers:
  - manual: true
steps:
  - id: approval
    type: gate
    with: {}
  - id: next
    type: action
    with: {}
---
`, { id: 'reject-gate', path: 'reject.md', scope: 'project' })
  let calls = 0
  const engine = new WorkflowEngine(async () => { calls++ })
  const id = engine.start('/project', gate, {}, {})
  expect(engine.isWorking()).toBe(true)
  await vi.waitFor(() => expect(engine.get(id)?.status).toBe('waiting'))
  expect([engine.isRunning(), engine.isWorking()]).toEqual([true, false])
  expect(engine.decideGate(id, 'approval', 1, false)).toBe(true)
  await vi.waitFor(() => expect(engine.get(id)?.status).toBe('failed'))
  expect(calls).toBe(0)
})

describe('precheck', () => {
  const file = (id: string) => parseWorkflow(definition.source.replace('steps:', 'precheck: ready\nsteps:'), { ...definition, id })
  const automatic = { event: 'pullRequest.merged' }
  const done = (engine: WorkflowEngine, id: string) => vi.waitFor(() => expect(engine.get(id)?.ownerPid).toBeNull())

  it('goes on when it passes, and is not asked for a run by hand', async () => {
    const precheck = vi.fn<WorkflowPrecheck>(async () => ({ passed: true, output: { exitCode: 0 } }))
    const engine = new WorkflowEngine(async () => 1, precheck)
    const id = engine.start('/project', file('pre-pass'), automatic, {})
    await done(engine, id)
    expect(engine.get(id)?.status).toBe('succeeded')
    expect(engine.attempts(id).map(({ stepId, status }) => `${stepId} ${status}`).sort()).toEqual(['$precheck succeeded', 'first succeeded', 'second succeeded'])
    const manual = engine.start('/project', file('pre-pass'), { manual: true }, {})
    await done(engine, manual)
    expect(engine.get(manual)?.status).toBe('succeeded')
    expect(precheck).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['skipped', async () => ({ passed: false, reason: 'exit code 3', output: { exitCode: 3 } })],
    ['failed', async () => { throw new Error('exit code 3') }],
  ] as const)('leaves a %s run with the reason and starts nothing', async (status, precheck) => {
    const execute = vi.fn()
    const engine = new WorkflowEngine(execute, precheck)
    const id = engine.start('/project', file(`pre-${status}`), automatic, {})
    await done(engine, id)
    expect(engine.get(id)).toMatchObject({ status, planId: null, startedAt: expect.any(Number), endedAt: expect.any(Number) })
    expect(engine.attempts(id)).toMatchObject([{ stepId: '$precheck', status, error: 'exit code 3' }])
    await new WorkflowEngine(execute, precheck).recover()
    expect(engine.attempts(id)).toHaveLength(1)
    expect(execute).not.toHaveBeenCalled()
    expect(engine.list('/project').some((run) => run.id === id)).toBe(true)
  })

  it('counts as an active run, and can be cancelled', async () => {
    const execute = vi.fn()
    const engine = new WorkflowEngine(execute, (_run, _action, signal) => new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })))
    const id = engine.start('/project', file('pre-cancel'), automatic, {})
    expect(engine.get(id)?.status).toBe('running')
    expect(() => engine.start('/project', file('pre-cancel'), automatic, {})).toThrow('active run')
    const other = engine.start('/project', file('pre-other'), automatic, {})
    expect(engine.cancel(id) && engine.cancel(other)).toBe(true)
    await done(engine, id)
    expect(engine.get(id)?.status).toBe('cancelled')
    expect(engine.attempts(id)).toMatchObject([{ status: 'cancelled' }])
    expect(execute).not.toHaveBeenCalled()
  })

  it('asks again when the runtime stopped before the answer', async () => {
    const execute = vi.fn(async () => 1)
    let stopAction = () => {}
    const stopped = new WorkflowEngine(execute, () => new Promise((_, reject) => { stopAction = () => reject(new Error('cancelled')) }))
    const id = stopped.start('/project', file('pre-restart'), automatic, {})
    stopped.stop()
    stopAction()
    await done(stopped, id)
    expect(stopped.get(id)?.status).toBe('running')
    expect(execute).not.toHaveBeenCalled()
    const precheck = vi.fn<WorkflowPrecheck>(async () => ({ passed: true, output: {} }))
    const next = new WorkflowEngine(execute, precheck)
    await next.resume(id)
    expect(next.get(id)?.status).toBe('succeeded')
    expect(precheck).toHaveBeenCalledTimes(1)
    expect(next.attempts(id).filter(({ stepId }) => stepId === '$precheck')).toMatchObject([
      { attempt: 2, status: 'succeeded', superseded: false }, { attempt: 1, status: 'failed', error: 'interrupted', superseded: true },
    ])
  })
})
