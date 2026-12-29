import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { getRawSqlite, initDb } from '../db'
import { getProjectActionsState, stopAllRuns, trustProject } from '../project-actions'
import { parseWorkflow } from './definitions'
import { inspectWorkflows, workflowEngine } from './runtime'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
const dispatch = vi.hoisted(() => vi.fn())
vi.mock('../orchestrator', () => ({ dispatchSessionAssignments: dispatch }))
vi.mock('../session-registry', () => ({ getSession: () => undefined }))
vi.mock('../session-assignments', () => ({ getAssignment: vi.fn(), updateAssignment: vi.fn() }))

let root: string
let project: string
const config = (actions: Record<string, unknown>) => fs.writeFile(path.join(project, '.agentkeeper/project.json'), JSON.stringify({ actions }))
const actions = {
  pass: { run: 'exit 0' },
  fail: { run: 'echo nothing to do && exit 3' },
  slow: { run: 'sleep 30', timeoutSec: 0.3 },
  serve: { run: 'sleep 30', kind: 'server' },
}
const trust = async () => trustProject(project, (await getProjectActionsState(project)).hash!)

/** The agent step has no session to run in, so it fails if the precheck lets it start. */
async function run(precheck: string) {
  const file = parseWorkflow(`---
name: Test
triggers:
  - event: pullRequest.checksFailed
precheck: ${precheck}
allowOverlap: true
steps:
  - id: agent
    type: agent
    with: {assignment: Fix it}
---
`, { id: precheck, scope: 'project', path: 'test.md' })
  expect(file.errors).toEqual([])
  const id = workflowEngine.start(project, file, { event: 'pullRequest.checksFailed' }, {})
  await vi.waitFor(() => expect(workflowEngine.get(id)?.ownerPid).toBeNull(), { timeout: 10_000 })
  return (await inspectWorkflows(project)).runs.find((candidate) => candidate.id === id)!
}

beforeAll(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'workflow-precheck-')))
  vi.spyOn(os, 'homedir').mockReturnValue(path.join(root, 'home'))
  project = path.join(root, 'project')
  await fs.mkdir(path.join(project, '.agentkeeper'), { recursive: true })
  await initDb(root, 'test')
  getRawSqlite().prepare('INSERT INTO projects (path, name, last_opened_at) VALUES (?, ?, 1)').run(project, 'Test')
})
afterAll(async () => {
  stopAllRuns()
  vi.restoreAllMocks()
  getRawSqlite().close()
  await fs.rm(root, { recursive: true, force: true })
})

it('does not run an untrusted command, and says so', async () => {
  const marker = path.join(root, 'ran')
  await config({ pass: { run: `touch '${marker}'` } })
  const result = await run('pass')
  expect(result).toMatchObject({ status: 'failed', planId: null, steps: [{ precheck: true, status: 'failed', error: expect.stringMatching(/trust/) }] })
  await expect(fs.access(marker)).rejects.toThrow()
})

it('skips the run on a failed exit code or a timeout, and starts no agent', async () => {
  await config(actions)
  await trust()
  expect(await run('fail')).toMatchObject({
    status: 'skipped', planId: null,
    steps: [{ precheck: true, status: 'skipped', error: expect.stringMatching(/exit code 3[\s\S]*nothing to do/), output: expect.stringContaining('actionRunId') }],
  })
  expect(await run('slow')).toMatchObject({ status: 'skipped', steps: [{ status: 'skipped', error: expect.stringMatching(/too long/) }] })
  expect(dispatch).not.toHaveBeenCalled()
}, 20_000)

it('fails visibly for an action that is missing or has no exit code', async () => {
  expect(await run('missing')).toMatchObject({ status: 'failed', steps: [{ precheck: true, error: expect.stringMatching(/no action "missing"/) }] })
  expect(await run('serve')).toMatchObject({ status: 'failed', steps: [{ precheck: true, error: expect.stringMatching(/server/) }] })
})

it('goes on to the steps when the precheck passes', async () => {
  const { steps } = await run('pass')
  expect(steps.map((step) => [step.stepId, step.status])).toContainEqual(['$precheck', 'succeeded'])
  expect(steps.some((step) => step.stepId === 'agent')).toBe(true)
}, 20_000)
