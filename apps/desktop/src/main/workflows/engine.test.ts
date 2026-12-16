import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { getRawSqlite, initDb } from '../db'
import { parseWorkflow } from './definitions'
import { WorkflowEngine } from './engine'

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
})

it('blocks an interrupted non-idempotent attempt on recovery', async () => {
  const raw = getRawSqlite()
  raw.prepare(`INSERT INTO workflow_runs (id, project_path, workflow_id, definition_hash, definition, trigger, inputs, status)
    VALUES ('interrupted', '/project', 'test', ?, ?, '{}', '{}', 'running')`)
    .run(definition.hash, JSON.stringify(definition.definition))
  raw.exec(`INSERT INTO workflow_steps (run_id, step_id, attempt, status, started_at)
    VALUES ('interrupted', 'first', 1, 'running', 1)`)
  const executor = vi.fn()
  const engine = new WorkflowEngine(executor)
  await engine.recover()
  expect(executor).not.toHaveBeenCalled()
  expect(engine.get('interrupted')?.status).toBe('failed')
  expect(engine.attempts('interrupted')[0]).toMatchObject({ status: 'failed', error: 'interrupted' })
})
