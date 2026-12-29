import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { getRawSqlite, initDb } from '../db'
import { normalizePluginEmittedEvent } from '../plugin-event-policy'
import { approvals, configureAutomation, due, WorkflowDispatcher } from './automation'
import { parseWorkflow } from './definitions'
import { WorkflowEngine } from './engine'

const projects: { path: string; remotes: { provider: string; repository: string }[] }[] = []
const parent = '34d08871-3557-4a2b-82fb-22696c620115'
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('../store', () => ({ recentProjectsStore: { list: () => projects } }))
vi.mock('../session-registry', () => ({
  getSession: (id: string) => id === parent ? { projectPath: projects[0]?.path } : undefined,
  listSessions: (project: string) => project === projects[0]?.path ? [{ workItem: { sourceId: 'jira', itemId: 'ABC-2' } }] : [],
}))

let root: string
const source = `---
name: Test
triggers:
  - schedule: '0 9 * * 1-5'
    tz: America/New_York
    catchUp: runOnce
  - event: pullRequest.merged
    where: {baseBranch: main}
  - event: workItem.statusChanged
    where: {statusCategory: done}
inputs:
  type: object
  properties:
    count: {type: integer}
  required: [count]
allowOverlap: true
steps:
  - id: run
    type: agent
    with: {assignment: test}
---
`
const meta = { id: 'test', scope: 'project', path: 'test.md' } as const
const options = { hash: parseWorkflow(source, meta).hash, scope: 'project' as const, inputs: { count: 2 }, parentSessionId: parent }
const engine = new WorkflowEngine(async () => 'fixture')
const dispatcher = new WorkflowDispatcher(engine)
const filename = (project: string) => path.join(project, '.agentkeeper/workflows/test.md')
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'workflow-dispatch-'))
  vi.spyOn(os, 'homedir').mockReturnValue(path.join(root, 'empty'))
  await initDb(root, 'test')
  for (const name of ['one', 'two']) {
    const project = path.join(root, name)
    projects.push({ path: project, remotes: [{ provider: 'github', repository: 'acme/' + name }] })
    await fs.mkdir(path.dirname(filename(project)), { recursive: true })
    await fs.writeFile(filename(project), source)
    getRawSqlite().prepare('INSERT INTO projects (path, name, last_opened_at) VALUES (?, ?, 1)').run(project, name)
  }
})
afterAll(async () => {
  await vi.waitFor(() => expect(engine.list(projects[0]!.path).every(run => run.ownerPid === null)).toBe(true))
  vi.restoreAllMocks()
  getRawSqlite().close()
  await fs.rm(root, { recursive: true, force: true })
})

it('explains invalid triggers', () => {
  const errors = (from: string, to: string) => parseWorkflow(source.replace(from, to), meta).errors.join()
  expect(errors('0 9 * * 1-5', '0 24 * * *')).toMatch(/^triggers\.0\.schedule: Invalid schedule/)
  expect(errors('America/New_York', 'Bad/Zone')).toMatch(/^triggers\.0\.tz: /)
  expect(errors('statusCategory: done', 'statusCategory: bogus')).toMatch(/^triggers\.2\.where\.statusCategory: /)
  expect(errors('event: pullRequest.merged', 'event: pullRequest.closed')).toMatch(/^triggers\.1: /)
})

it('rejects invalid zones, fields and category values', () => {
  for (const bad of [source.replace('America/New_York', 'Bad/Zone'), source.replace('baseBranch', 'statusCategory'), source.replace('done', 'invalid')]) {
    expect(parseWorkflow(bad, meta).definition).toBeNull()
  }
})

it('uses local time and distinguishes current minutes from skipped downtime', () => {
  const schedule = { schedule: '0 9 * * 1-5', tz: 'America/New_York', catchUp: 'skip' as const }
  const at = Date.parse('2026-06-01T13:00Z')
  expect(due(schedule, at - 60000, at)).toBe(at)
  expect(due(schedule, at - 60000, at + 60000)).toBeUndefined()
  expect(due(schedule, at, at)).toBeUndefined()
})

it('requires reviewed project-specific approval, persists schedule claims and pauses edits', async () => {
  const project = projects[0]!.path
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-01-05T13:59Z'))
  try {
    await dispatcher.dispatch()
    expect(engine.list(project)).toHaveLength(0)
    await expect(configureAutomation(project, 'test', { ...options, hash: 'old' })).rejects.toThrow()
    await expect(configureAutomation(projects[1]!.path, 'test', options)).rejects.toThrow()
    await expect(configureAutomation(project, 'test', { ...options, inputs: { count: 'two' } })).rejects.toThrow()
    await configureAutomation(project, 'test', options)
    clock.mockReturnValue(Date.parse('2026-01-07T16:00Z'))
    await Promise.all([dispatcher.dispatch(), new WorkflowDispatcher(engine).dispatch()])
    await new WorkflowDispatcher(engine).dispatch()
    const runs = engine.list(project)
    expect(runs).toHaveLength(1)
    expect(JSON.parse(runs[0]!.trigger)).toMatchObject({ scheduledAt: '2026-01-05T14:00:00.000Z', parentSessionId: parent })
    expect(JSON.parse(runs[0]!.inputs)).toEqual(options.inputs)
    await fs.writeFile(filename(project), source + 'edited')
    clock.mockReturnValue(Date.parse('2026-01-09T16:00Z'))
    await dispatcher.dispatch()
    expect(engine.list(project)).toHaveLength(1)
  } finally {
    clock.mockRestore()
    await configureAutomation(project, 'test', null)
    await fs.writeFile(filename(project), source)
  }
})

it('scopes and filters real event shapes, deduplicates, observes Jira re-entry and disables', async () => {
  const project = projects[0]!.path
  const count = engine.list(project).length
  const merge = { event: 'pullRequest.merged', payload: { repo: 'acme/one', number: 23, headSha: 'a'.repeat(40), headBranch: 'test', baseBranch: 'main' } }
  const jira = (statusCategory: string, workItemId = 'ABC-2') => ({ event: 'workItem.statusChanged', payload: { workItemId, statusCategory } })
  await dispatcher.dispatch(merge)
  await configureAutomation(project, 'test', options)
  await expect(dispatcher.dispatch(jira('bogus'))).rejects.toThrow()
  await dispatcher.dispatch(jira('done', 'OTHER-1'))
  await dispatcher.dispatch({ ...merge, payload: { ...merge.payload, repo: 'acme/two' } })
  await dispatcher.dispatch({ ...merge, payload: { ...merge.payload, number: 24, baseBranch: 'dev' } })
  expect(engine.list(project)).toHaveLength(count)
  await dispatcher.dispatch(merge)
  await new WorkflowDispatcher(engine).dispatch(merge)
  await dispatcher.dispatch(jira('done'))
  await dispatcher.dispatch(jira('done'))
  expect(engine.list(project)).toHaveLength(count + 2)
  await dispatcher.dispatch(jira('todo'))
  await dispatcher.dispatch(jira('done'))
  await configureAutomation(project, 'test', null)
  await dispatcher.dispatch({ ...merge, payload: { ...merge.payload, number: 25 } })
  expect(approvals(project).size).toBe(0)
  expect(engine.list(project)).toHaveLength(count + 3)
})

describe('pull request events', () => {
  const events = ['pullRequest.merged', 'pullRequest.opened', 'pullRequest.checksFailed', 'pullRequest.reviewReceived', 'pullRequest.changesRequested']
  const text = source.replace(/triggers:[\s\S]*inputs:/, `triggers:\n${events.map(event => `  - event: ${event}\n    where: {baseBranch: main}\n`).join('')}inputs:`)
  let project: string
  let before: Set<string>
  /** As a plugin sends it, through the check of the host. A new dispatcher each time stands for a restart. */
  const send = (name: string, payload: Record<string, unknown> = {}) => new WorkflowDispatcher(engine).dispatch(
    normalizePluginEmittedEvent('github', `pullRequest.${name}`, { repo: 'acme/one', number: 50, headSha: 'a'.repeat(40), headBranch: 'fix', baseBranch: 'main', ...payload }))
  const started = () => engine.list(project).filter(run => !before.has(run.id)).map(run => JSON.parse(run.trigger).event.replace('pullRequest.', '')).sort()

  beforeEach(async () => {
    project = projects[0]!.path
    await fs.writeFile(filename(project), text)
    await configureAutomation(project, 'test', { ...options, hash: parseWorkflow(text, meta).hash })
    before = new Set(engine.list(project).map(run => run.id))
  })
  afterEach(async () => {
    await configureAutomation(project, 'test', null)
    await fs.writeFile(filename(project), source)
  })

  it('starts one run for each failed commit, also after a restart', async () => {
    await send('checksFailed')
    await Promise.all([send('checksFailed'), send('checksFailed', { repo: 'Acme/One' })])
    expect(started()).toEqual(['checksFailed'])
    await send('checksFailed', { headSha: 'b'.repeat(40) })
    await send('checksFailed')
    expect(started()).toEqual(['checksFailed', 'checksFailed'])
    await send('checksFailed', { headSha: 'c'.repeat(40), baseBranch: 'dev' })
    await send('checksFailed', { headSha: 'c'.repeat(40), repo: 'acme/two' })
    expect(started()).toHaveLength(2)
  })

  it('keeps the events of one pull request apart, and each review', async () => {
    for (const name of ['opened', 'checksFailed', 'merged']) { await send(name); await send(name, { headSha: name === 'checksFailed' ? 'a'.repeat(40) : 'd'.repeat(40) }) }
    for (const reviewId of ['R_1', 'R_1', 'R_2']) await send('reviewReceived', { reviewId })
    await send('changesRequested', { reviewId: 'R_2' })
    await send('checksFailed')
    expect(started()).toEqual(['changesRequested', 'checksFailed', 'merged', 'opened', 'reviewReceived', 'reviewReceived'])
    // From a plugin that does not name the review.
    await send('reviewReceived')
    await send('reviewReceived')
    expect(started()).toHaveLength(7)
  })

  it('keeps what an approval from an earlier version has seen, and stays bounded', async () => {
    const state = { ...approvals(project).get('test')!, seen: { 'pr:acme/one#50': 'merged', 'jira:ABC-2': 'done' } as Record<string, string> }
    const store = () => getRawSqlite().prepare('UPDATE workflow_automation SET state = ? WHERE project_path = ?').run(JSON.stringify(state), project)
    store()
    await send('merged')
    expect(started()).toEqual([])
    for (let index = 0; index < 600; index++) state.seen[`checksFailed:acme/one#${index}@x`] = 'seen'
    store()
    await send('checksFailed')
    const { seen } = approvals(project).get('test')!
    expect(Object.keys(seen)).toHaveLength(500)
    expect(Object.keys(seen).at(-1)).toBe(`checksFailed:acme/one#50@${'a'.repeat(40)}`)
    await send('checksFailed')
    expect(started()).toEqual(['checksFailed'])
  })

  it('rejects values that are not what the event promises', async () => {
    const payload = { repo: 'acme/one', number: 50, headSha: 'a'.repeat(40), headBranch: 'fix', baseBranch: 'main' }
    for (const bad of [{ headSha: 'main; rm -rf /' }, { reviewId: '$(id)' }, { extra: 'x' }, { number: '50' }]) {
      await expect(dispatcher.dispatch({ event: 'pullRequest.reviewReceived', payload: { ...payload, ...bad } })).rejects.toThrow()
    }
    await expect(dispatcher.dispatch({ event: 'pullRequest.closed', payload })).rejects.toThrow()
    expect(started()).toEqual([])
  })
})

it('retains the gate and overlap policy for event runs', async () => {
  const project = projects[0]!.path
  await vi.waitFor(() => expect(engine.list(project).every(run => run.ownerPid === null)).toBe(true))
  const gated = source.replace('allowOverlap: true', 'allowOverlap: false')
    .replace('type: agent', 'type: gate')
    .replace('assignment: test', "prompt: 'Review #${{ trigger.payload.number }}'")
  await fs.writeFile(filename(project), gated)
  await configureAutomation(project, 'test', { ...options, hash: parseWorkflow(gated, meta).hash })
  const merge = (number: number) => dispatcher.dispatch({
    event: 'pullRequest.merged',
    payload: { repo: 'acme/one', number, headSha: 'a'.repeat(40), headBranch: 'test', baseBranch: 'main' },
  })
  const count = engine.list(project).length
  await merge(37)
  await vi.waitFor(() => expect(engine.list(project).some(run => run.status === 'waiting')).toBe(true))
  const run = engine.list(project).find(run => run.status === 'waiting')!
  try {
    expect(JSON.parse(engine.attempts(run.id)[0]!.output!)).toEqual({ prompt: 'Review #37' })
    expect(engine.waitingGates()).toMatchObject([{ runId: run.id, stepId: 'run', attempt: 1, projectPath: project, name: 'Test', prompt: 'Review #37' }])
    await merge(38)
    expect(engine.list(project)).toHaveLength(count + 1)
    expect(approvals(project).get('test')?.error).toBeTruthy()
    await configureAutomation(project, 'test', null)
    expect(engine.get(run.id)?.status).toBe('waiting')
  } finally {
    engine.cancel(run.id)
    await fs.writeFile(filename(project), source)
  }
})

describe('time', () => {
  const at = (text: string) => Date.parse(text)
  const schedule = (catchUp: string, cron = '0 9 * * *') => source.replace("'0 9 * * 1-5'", `'${cron}'`).replace('catchUp: runOnce', `catchUp: ${catchUp}`)
  let project: string
  let clock: MockInstance<() => number>
  let before = new Set<string>()
  const scheduled = () => engine.list(project).filter(run => !before.has(run.id)).map(run => JSON.parse(run.trigger).scheduledAt as string).sort()

  async function approve(text: string, now: string) {
    project = projects[1]!.path
    clock.mockReturnValue(at(now))
    // The parent only matters to agent steps.
    const gate = text.replace('type: agent', 'type: gate').replace('assignment: test', 'prompt: test')
    await fs.writeFile(filename(project), gate)
    await configureAutomation(project, 'test', { ...options, hash: parseWorkflow(gate, meta).hash })
    before = new Set(engine.list(project).map(run => run.id))
  }
  const tick = async (now: string) => { clock.mockReturnValue(at(now)); await new WorkflowDispatcher(engine).dispatch() }

  beforeEach(() => { clock = vi.spyOn(Date, 'now') })
  afterEach(async () => {
    clock.mockRestore()
    await configureAutomation(project, 'test', null)
    for (const run of engine.list(project)) engine.cancel(run.id)
    await vi.waitFor(() => expect(engine.list(project).every(run => run.ownerPid === null)).toBe(true))
  })

  it('skips what was missed while asleep or stopped', async () => {
    await approve(schedule('skip'), '2026-06-01T12:00Z')
    await tick('2026-06-03T14:00:40Z')
    expect(scheduled()).toEqual([])
    await tick('2026-06-04T13:00:40Z')
    expect(scheduled()).toEqual(['2026-06-04T13:00:00.000Z'])
    await tick('2026-06-04T13:00:55Z')
    expect(scheduled()).toHaveLength(1)
  })

  it('makes up one run for everything missed', async () => {
    await approve(schedule('runOnce'), '2026-06-01T12:00Z')
    await tick('2026-06-03T14:00Z')
    await tick('2026-06-03T14:01Z')
    expect(scheduled()).toEqual(['2026-06-01T13:00:00.000Z'])
  })

  it('does not repeat a run after a small clock correction, and recovers from a wrong clock', async () => {
    await approve(schedule('skip'), '2026-06-01T12:00Z')
    await tick('2026-06-01T13:00Z')
    await tick('2026-06-01T12:58Z')
    await tick('2026-06-01T13:00Z')
    expect(scheduled()).toHaveLength(1)
    // Years ahead for a moment, then right again.
    await tick('2031-01-01T00:00Z')
    await tick('2026-06-01T20:00Z')
    await tick('2026-06-02T13:00Z')
    expect(scheduled()).toEqual(['2026-06-01T13:00:00.000Z', '2026-06-02T13:00:00.000Z'])
  })

  it('runs once through each daylight saving change', async () => {
    await approve(schedule('skip', '30 1 * * *'), '2026-11-01T04:00Z')
    for (let time = at('2026-11-01T04:00Z'); time <= at('2026-11-01T08:00Z'); time += 60_000) await tick(new Date(time).toISOString())
    expect(scheduled()).toEqual(['2026-11-01T05:30:00.000Z'])
  })

  it('considers each minute even when an earlier project is slow', async () => {
    await approve(schedule('skip'), '2026-06-01T12:59Z')
    const slow = new WorkflowDispatcher(engine)
    slow.start()
    clock.mockReturnValue(at('2026-06-01T13:00Z'))
    slow.enqueue()
    clock.mockReturnValue(at('2026-06-01T13:07Z'))
    await vi.waitFor(() => expect(scheduled()).toEqual(['2026-06-01T13:00:00.000Z']))
    slow.stop()
  })
})

it('does nothing after it is stopped', async () => {
  const project = projects[0]!.path
  await configureAutomation(project, 'test', options)
  const count = engine.list(project).length
  const stopped = new WorkflowDispatcher(engine)
  stopped.start()
  stopped.enqueue({ event: 'pullRequest.merged', payload: { repo: 'acme/one', number: 77, headSha: 'a'.repeat(40), headBranch: 'x', baseBranch: 'main' } })
  stopped.stop()
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(engine.list(project)).toHaveLength(count)
  await expect(configureAutomation(project, 'test', options)).rejects.toThrow('already on')
  await configureAutomation(project, 'test', null)
})
