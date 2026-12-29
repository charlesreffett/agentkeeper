require('./background.cjs')
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHmac, randomBytes } = require('node:crypto')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const readline = require('node:readline')
// Run after pnpm build from apps/desktop. Turns workflow schedules on in the real
// app, quits it, and checks which of them fire. Everything waits for the same
// real minute, so the scenarios run side by side, each in its own app.
//   on      "keep agents running" accepted from the offer: fires with no app, waits at its gate, pauses after an edit
//   off     offer declined, asked once: nothing fires; the next launch skips or makes up the missed run
//   precheck a failing precheck leaves a skipped run in the panel, starts no agent, and does not repeat after a restart
//   server  --target=<lab host> only: fires on a server with no desktop connected
// --shots=<dir> keeps screenshots.
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const shots = arg('shots')
const target = arg('target')
if (shots) fs.mkdirSync(shots, { recursive: true })

const root = path.resolve(__dirname, '..')
const executablePath = require('electron')
const base = fs.realpathSync(fs.mkdtempSync('/tmp/ak-sch-'))
const lab = process.env.AGENTKEEPER_LAB_NAME
const sshConfig = path.resolve(root, '../../scripts/runtime-lab', lab && lab !== 'agentkeeper-lab' ? `.state-${lab}` : '.state', 'ssh_config')
const onServer = (command) => execFileSync('/usr/bin/ssh', ['-F', sshConfig, target, command], { encoding: 'utf8' })

const MINUTE = 60_000
// Far enough away for every app to start and be set up before it.
const due = Math.ceil((Date.now() + 45_000) / MINUTE) * MINUTE
const dueText = new Date(due).toISOString()
const cron = `${new Date(due).getUTCMinutes()} ${new Date(due).getUTCHours()} * * *`

const workflow = (name, catchUp, steps) => `---
name: ${name}
triggers:
  - schedule: '${cron}'
    tz: UTC
    catchUp: ${catchUp}
steps:
${steps}
---
`
const DONE = "  - id: done\n    type: wait\n    with: {until: '2020-01-01T00:00:00Z'}"
const GATE = `${DONE}\n  - id: review\n    type: gate\n    with: {prompt: 'Look at the run of \${{ trigger.scheduledAt }}'}`

const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(what, check, timeout = 20_000) {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await sleep(100)
  }
}
const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
})
const spawned = new Set()
const apps = new Set()
const pages = new Map()
let count = 0
const pass = (name, detail) => { count++; console.log(`PASS ${name} — ${detail}`) }

class Scenario {
  constructor(name) {
    this.name = name
    this.dir = path.join(base, name)
    this.userData = path.join(this.dir, 'app')
    this.project = path.join(this.dir, 'project')
    fs.mkdirSync(path.join(this.project, '.agentkeeper/workflows'), { recursive: true })
    execFileSync('git', ['init', '-q', this.project])
  }

  file(id) { return path.join(this.project, '.agentkeeper/workflows', `${id}.md`) }

  async launch(extraPath) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_|npm_|AGENTKEEPER_)/.test(k)))
    this.app = await _electron.launch({
      executablePath, timeout: 60_000,
      args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', root],
      env: {
        ...env, ...(extraPath ? { PATH: `${extraPath}:${env.PATH}` } : {}), AGENTKEEPER_BACKGROUND: process.env.AGENTKEEPER_BACKGROUND, AGENTKEEPER_USER_DATA_DIR: this.userData,
        AGENTKEEPER_DEBUG_PORT: String(await freePort()), AGENTKEEPER_STUB_HARNESS: '1',
      },
    })
    this.process = this.app.process()
    apps.add(this.process)
    this.page = await this.app.firstWindow()
    pages.set(this.name, this.page)
    await this.page.waitForFunction(() => !!window.agentkeeper, null, { timeout: 30_000 })
    const local = await until('the local runtime', () => this.page.evaluate(async () => (await window.agentkeeper.runtime.list()).find((r) => r.kind === 'local' && r.state === 'connected' && r.background) ?? null))
    this.pid = local.runtime.pid
    spawned.add(this.pid)
    return this.page
  }

  async quit() {
    await this.app.close()
    apps.delete(this.process)
  }

  async openPanel(projectRef) {
    const session = await this.page.evaluate(async (ref) => {
      const { path: projectPath } = await window.agentkeeper.projects.add(ref)
      return window.agentkeeper.sessions.start({ projectPath, initialPrompt: 'hello', harnessId: 'stub', model: 'stub' })
    }, projectRef)
    // Clicked, because a new window still opens its own draft for a moment.
    await this.page.locator(`[data-testid=session-row][data-session-id="${session}"]`).click({ timeout: 20_000 })
    await this.page.getByTestId('workflows-open').click({ timeout: 20_000 })
    await this.page.getByTestId('workflows-panel').waitFor()
  }

  card(id) { return this.page.locator(`[data-workflow="${id}"]`) }

  async enable(id) {
    await this.card(id).locator('summary').click()
    await this.card(id).getByTestId('workflow-enable').click()
    await this.state(id, 'Automatic')
  }

  state(id, text) {
    return this.card(id).getByTestId('workflow-state').filter({ hasText: text }).waitFor({ timeout: 10_000 })
  }

  overview(projectRef) { return this.page.evaluate((ref) => window.agentkeeper.workflows.inspect(ref), projectRef) }
  settings() { return this.page.evaluate(() => window.agentkeeper.settings.get()) }
  async shot(name) { if (shots) await this.page.screenshot({ path: path.join(shots, `${this.name}-${name}.png`) }) }

  /** A client without a desktop's capabilities, for when no app is open. */
  async ask(method, params) {
    const dir = path.join(this.userData, 'runtime')
    const { socketPath } = JSON.parse(fs.readFileSync(path.join(dir, 'agentkeeperd.lock'), 'utf8'))
    const token = fs.readFileSync(path.join(dir, 'agentkeeperd.token'), 'utf8').trim()
    const socket = net.connect(socketPath)
    const waiting = new Map()
    let next = 1
    readline.createInterface({ input: socket }).on('line', (line) => {
      const { id, result, error } = JSON.parse(line)
      if (error) waiting.get(id)?.reject(new Error(error.message))
      else waiting.get(id)?.resolve(result)
    })
    const request = (name, args) => new Promise((resolve, reject) => {
      const id = next++
      waiting.set(id, { resolve, reject })
      socket.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: name, params: args })}\n`)
    })
    try {
      const nonce = randomBytes(32).toString('hex')
      const challenge = await request('runtime.challenge', { nonce })
      // As apps/desktop/runtime/src/auth.ts.
      const proof = createHmac('sha256', token).update(`agentkeeperd/client\n${nonce}\n${challenge.nonce}`).digest('hex')
      await request('runtime.hello', { proof, protocol: challenge.protocol, client: { name: 'e2e', capabilities: [] } })
      return await request(method, params)
    } finally {
      socket.destroy()
    }
  }
}

const inTime = () => assert(Date.now() < due - 1_000, 'setting up took longer than the time left before the scheduled minute')
const waitUntilTime = (time) => sleep(Math.max(0, time - Date.now()))
const runsOf = (overview, id) => overview.runs.filter((run) => run.workflowId === id)

async function keepsRunning() {
  const it = new Scenario('on')
  fs.writeFileSync(it.file('nightly'), workflow('Nightly', 'skip', GATE))
  fs.writeFileSync(it.file('edited'), workflow('Edited', 'runOnce', DONE))
  const page = await it.launch()
  const ref = `local~${it.project}`
  await it.openPanel(ref)
  await it.state('nightly', 'Off')
  await it.card('nightly').getByTestId('schedules-end-with-app').waitFor()
  await it.enable('nightly')
  await page.getByTestId('keep-running-offer').waitFor({ timeout: 10_000 })
  await it.shot('offer')
  await page.getByTestId('offer-accept').click()
  await until('the setting', async () => (await it.settings()).keepRuntimeRunning)
  await it.card('nightly').getByTestId('schedules-end-with-app').waitFor({ state: 'detached' })
  await until('the runtime to take the setting', () => page.evaluate(async () => (await window.agentkeeper.runtime.list())[0].background?.keepRunning))
  await it.enable('edited')
  assert.equal(await page.getByTestId('keep-running-offer').count(), 0)
  await it.shot('enabled')
  pass('offer-accepted', 'the first schedule offered to keep agents running, and accepting turned the setting on')

  fs.appendFileSync(it.file('edited'), '\nEdited after the review.\n')
  await it.state('edited', 'Paused')
  await it.shot('paused')
  await it.quit()
  inTime()
  assert(alive(it.pid), 'the runtime stopped')
  await waitUntilTime(due)
  const fired = await until('the run', async () => {
    const overview = await it.ask('workflows:inspect', [it.project])
    return runsOf(overview, 'nightly')[0]?.status === 'waiting' && overview
  }, 30_000)
  const [run] = runsOf(fired, 'nightly')
  assert.equal(run.trigger.scheduledAt, dueText)
  assert(run.startedAt >= due)
  pass('fires-without-app', `the app was closed; runtime ${it.pid} started the ${dueText} run ${Math.round((run.startedAt - due) / 100) / 10}s into its minute`)
  // Two more looks at the same minute.
  await waitUntilTime(due + 32_000)
  const later = await it.ask('workflows:inspect', [it.project])
  assert.equal(runsOf(later, 'nightly').length, 1, 'the schedule fired twice')
  assert.equal(runsOf(later, 'edited').length, 0, 'a file edited after its review ran')
  assert.equal(later.approvals.find(({ id }) => id === 'edited').active, false)
  pass('edit-pauses', 'the workflow edited after its review did not run')

  const again = await it.launch()
  await again.getByRole('button', { name: /inbox/i }).first().click()
  const gate = again.getByTestId('inbox-gate')
  await gate.filter({ hasText: `Look at the run of ${dueText}` }).waitFor({ timeout: 20_000 })
  await it.shot('inbox')
  await gate.getByRole('button', { name: 'Approve' }).click()
  await until('the run to finish', async () => runsOf(await it.overview(ref), 'nightly')[0].status === 'succeeded')
  pass('gate-waits', 'the run waited at its gate with nobody connected, and went on once approved from the Inbox')
  await again.evaluate(() => window.agentkeeper.runtime.quitAndStop()).catch(() => {})
  await until('the runtime to stop', () => !alive(it.pid), 10_000)
}

async function stopsWithApp() {
  const it = new Scenario('off')
  for (const catchUp of ['skip', 'runOnce']) fs.writeFileSync(it.file(catchUp), workflow(catchUp, catchUp, DONE))
  const page = await it.launch()
  const ref = `local~${it.project}`
  await it.openPanel(ref)
  await it.enable('skip')
  await page.getByTestId('offer-decline').click({ timeout: 10_000 })
  await until('the answer', async () => (await it.settings()).keepRunningOffered)
  await it.enable('runOnce')
  await sleep(500)
  assert.equal(await page.getByTestId('keep-running-offer').count(), 0, 'asked again after a no')
  assert.equal((await it.settings()).keepRuntimeRunning, false)
  await it.card('runOnce').getByTestId('schedules-end-with-app').waitFor()
  await it.shot('declined')
  pass('offer-declined', 'asked once; the setting stayed off and the panel says schedules need the app')
  await it.quit()
  inTime()
  await until('the runtime to stop', () => !alive(it.pid), 10_000)
  await waitUntilTime(due + MINUTE + 1_000)

  await it.launch()
  const overview = await until('the made-up run', async () => {
    const found = await it.overview(ref)
    return runsOf(found, 'runOnce')[0]?.status === 'succeeded' && found
  })
  const [run] = runsOf(overview, 'runOnce')
  assert.equal(runsOf(overview, 'runOnce').length, 1)
  assert.equal(run.trigger.scheduledAt, dueText)
  assert(run.startedAt > due + MINUTE, 'it ran while the app was closed')
  assert.equal(runsOf(overview, 'skip').length, 0)
  pass('off-does-not-fire', `nothing ran at ${dueText} with the app closed; the next launch made up one runOnce run and skipped the other`)
  await it.quit()
  await until('the runtime to stop', () => !alive(it.pid), 10_000)
}

async function precheckSkips() {
  const it = new Scenario('precheck')
  const agent = "  - id: work\n    type: agent\n    with: {assignment: 'Never started'}"
  const events = ['opened', 'checksFailed', 'reviewReceived', 'changesRequested'].map((name) => `  - event: pullRequest.${name}`).join('\n')
  const withPrecheck = (name) => workflow(name, 'skip', agent).replace('steps:', `${events}\nprecheck: ${name}\nsteps:`)
  for (const name of ['quiet', 'missing']) fs.writeFileSync(it.file(name), withPrecheck(name))
  fs.writeFileSync(path.join(it.project, '.agentkeeper/project.json'), JSON.stringify({ actions: { quiet: { run: 'echo nothing to do && exit 3' } } }))
  const page = await it.launch()
  const ref = `local~${it.project}`
  await it.openPanel(ref)
  await page.evaluate(async (project) => window.agentkeeper.projectActions.trust(project, (await window.agentkeeper.projectActions.get(project)).hash), ref)
  for (const name of ['quiet', 'missing']) await it.enable(name)
  const sessions = () => page.getByTestId('session-row').count()
  const before = await sessions()
  inTime()
  await waitUntilTime(due)
  const overview = await until('both runs to end', async () => {
    const found = await it.overview(ref)
    return ['quiet', 'missing'].every((id) => runsOf(found, id)[0]?.steps[0]?.error) && found
  }, 30_000)
  const [skipped] = runsOf(overview, 'quiet')
  assert.equal(skipped.status, 'skipped')
  assert.equal(skipped.steps.length, 1)
  assert.match(skipped.steps[0].error, /exit code 3[\s\S]*nothing to do/)
  assert.equal(runsOf(overview, 'missing')[0].status, 'failed')
  assert.equal(await sessions(), before, 'an agent was started')
  const shown = page.locator('[data-run="quiet"]')
  await shown.filter({ hasText: 'Skipped' }).filter({ hasText: 'exit code 3' }).waitFor({ timeout: 10_000 })
  await it.shot('cards')
  await shown.scrollIntoViewIfNeeded()
  await it.shot('skipped')
  pass('precheck-skips', 'exit code 3 left one skipped run with the reason, a missing action a failed one, and no agent started')
  await it.quit()
  await until('the runtime to stop', () => !alive(it.pid), 10_000)
  await it.launch()
  const again = await it.overview(ref)
  assert.deepEqual(['quiet', 'missing'].map((id) => runsOf(again, id).length), [1, 1])
  pass('precheck-restart', 'both runs are still in the history after a restart, and neither was repeated')
  await it.quit()
  await until('the runtime to stop', () => !alive(it.pid), 10_000)
}

async function firesOnServer() {
  const it = new Scenario('server')
  const home = onServer('echo $HOME').trim()
  const folder = `${home}/agentkeeper-e2e-${path.basename(base).slice(-6)}`
  const bin = path.join(it.dir, 'bin')
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/sh\nexec /usr/bin/ssh -F '${sshConfig}' "$@"\n`, { mode: 0o755 })
  const connect = (page, id) => until('the server', () => page.evaluate(async (want) => (await window.agentkeeper.runtime.list()).find((r) => r.id === want && r.state === 'connected')?.id, id), 60_000)
  try {
    execFileSync('/usr/bin/ssh', ['-F', sshConfig, target, `mkdir -p '${folder}/.agentkeeper/workflows' && cd '${folder}' && git init -q && cat > .agentkeeper/workflows/nightly.md`], { input: workflow('Nightly', 'skip', DONE) })
    const page = await it.launch(bin)
    const id = await page.evaluate(async (host) => {
      const added = await window.agentkeeper.runtime.add({ name: 'Server', target: host })
      return added?.id ?? (await window.agentkeeper.runtime.list()).find((r) => r.kind === 'ssh').id
    }, target)
    await connect(page, id)
    const ref = `${id}~${folder}`
    await it.openPanel(ref)
    assert.equal(await it.card('nightly').getByTestId('schedules-end-with-app').count(), 0)
    await it.enable('nightly')
    await sleep(500)
    assert.equal(await page.getByTestId('keep-running-offer').count(), 0, 'offered for a workflow on a server')
    await it.shot('enabled')
    await it.quit()
    inTime()
    await waitUntilTime(due + 35_000)
    const back = await it.launch(bin)
    const reopened = Date.now()
    await connect(back, id)
    const runs = runsOf(await it.overview(ref), 'nightly')
    assert.equal(runs.length, 1)
    assert.equal(runs[0].trigger.scheduledAt, dueText)
    assert(runs[0].startedAt < reopened, 'it ran only after the desktop came back')
    pass('fires-on-server', `${target} ran it with no desktop connected, and there was no offer for a server`)
    await back.evaluate((project) => window.agentkeeper.projects.remove(project), ref)
    await it.quit()
  } finally {
    onServer(`rm -rf '${folder}' ~/.agentkeeper-stub/sessions/*${path.basename(folder)}*`)
  }
}

async function main() {
  console.log(`everything is scheduled for ${dueText}`)
  const results = await Promise.allSettled([keepsRunning(), stopsWithApp(), precheckSkips(), ...(target ? [firesOnServer()] : [])])
  const failed = results.filter(({ status }) => status === 'rejected')
  for (const { reason } of failed) console.error('FAIL', reason)
  if (failed.length) process.exitCode = 1
  else console.log(`${count} checks passed`)
}

main().catch((error) => { console.error(error); process.exitCode = 1 }).finally(async () => {
  if (process.exitCode && shots) for (const [name, page] of pages) await page.screenshot({ path: path.join(shots, `${name}-failure.png`) }).catch(() => {})
  for (const child of apps) child.kill('SIGKILL')
  await sleep(300)
  for (const pid of spawned) if (alive(pid)) { try { process.kill(pid, 'SIGKILL') } catch { /* Already gone. */ } }
  await sleep(300)
  const transcripts = path.join(os.homedir(), '.agentkeeper-stub/sessions')
  for (const name of fs.existsSync(transcripts) ? fs.readdirSync(transcripts) : []) {
    if (name.includes(path.basename(base))) fs.rmSync(path.join(transcripts, name), { recursive: true, force: true })
  }
  fs.rmSync(base, { recursive: true, force: true })
  process.exit()
})
