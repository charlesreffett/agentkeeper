const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
// Run after pnpm build from apps/desktop, on macOS. Checks which work makes the
// runtime hold a power assertion, and that it is gone after the work, the
// setting, a quit, and a crash. Looks only at helpers of the runtimes it starts.
// Takes about a minute. --shots=<dir> keeps screenshots.
if (process.platform !== 'darwin') {
  console.log('SKIP needs macOS')
  process.exit()
}
const shots = process.argv.find((a) => a.startsWith('--shots='))?.slice(8)
if (shots) fs.mkdirSync(shots, { recursive: true })

const root = path.resolve(__dirname, '..')
const executablePath = require('electron')
const runtimes = new Set()
const helpers = new Set()
const apps = new Set()
const folders = []

const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(what, check, timeout = 10_000) {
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

/** By its arguments, which name the runtime, so it is also found once orphaned. */
function helperOf(runtime) {
  const line = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n').find((entry) => entry.trim().endsWith(`caffeinate -i -w ${runtime}`))
  const pid = line ? Number(line.trim().split(/\s+/)[0]) : null
  if (pid) helpers.add(pid)
  return pid
}
const assertions = (pid) => execFileSync('pmset', ['-g', 'assertions'], { encoding: 'utf8' }).split('\n').filter((line) => line.includes(`pid ${pid}(`)).join('\n')
async function awake(runtime) {
  const helper = await until('the helper', () => helperOf(runtime))
  const held = await until('its assertion', () => assertions(helper))
  assert.match(held, /PreventUserIdleSystemSleep/)
  assert.doesNotMatch(held, /Display/)
  return helper
}
const released = async (runtime, helper, timeout) => {
  await until('the helper to end', () => !alive(helper) && !helperOf(runtime), timeout)
  assert.equal(assertions(helper), '')
}

function profile() {
  const data = fs.realpathSync(fs.mkdtempSync('/tmp/ak-awake-'))
  const project = path.join(data, 'project')
  fs.mkdirSync(project)
  execFileSync('git', ['init', '-q', project])
  folders.push(data, path.join(os.homedir(), '.agentkeeper-stub', 'sessions', `${data.replaceAll('/', '-')}-project`))
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_|npm_|AGENTKEEPER_)/.test(k)))
  return {
    async launch() {
      const env = { ...inherited, AGENTKEEPER_USER_DATA_DIR: path.join(data, 'app'), AGENTKEEPER_DEBUG_PORT: String(await freePort()), AGENTKEEPER_STUB_HARNESS: '1', AGENTKEEPER_STUB_DELAY_MS: '25' }
      const app = await _electron.launch({ executablePath, args: ['--disable-renderer-backgrounding', root], env, timeout: 60_000 })
      apps.add(app)
      const page = await app.firstWindow()
      await page.waitForFunction(() => !!window.agentkeeper, null, { timeout: 30_000 })
      return { app, page, pid: await this.runtime(page) }
    },
    async runtime(page, not) {
      const pid = await until('the local runtime', () => page.evaluate(async () => {
        const local = (await window.agentkeeper.runtime.list()).find((r) => r.kind === 'local')
        return local?.state === 'connected' && local.background ? local.runtime.pid : null
      }).then((found) => (found !== not ? found : null)), 30_000)
      runtimes.add(pid)
      return pid
    },
    /** `slow` turns take a second per word. */
    turn: (page, initialPrompt, permissionMode) => page.evaluate(async ({ dir, ...params }) => {
      const { path: projectPath } = await window.agentkeeper.projects.add(`local~${dir}`)
      return window.agentkeeper.sessions.start({ projectPath, harnessId: 'stub', model: 'stub', ...params })
    }, { initialPrompt, permissionMode, dir: project }),
    terminal: (page) => page.evaluate((dir) => window.agentkeeper.terminal.create(`local~${dir}`), project),
  }
}

const background = (page) => page.evaluate(async () => (await window.agentkeeper.runtime.list()).find((r) => r.kind === 'local').background)
async function toggle(page, id, on) {
  await page.evaluate(() => { location.hash = '#/settings/general' })
  const control = page.getByTestId(id)
  await control.waitFor()
  if ((await control.getAttribute('aria-checked') === 'true') !== on) await control.click()
  await until('the runtime to take the setting', async () => {
    const state = await background(page)
    return id === 'keep-awake' ? (state.keepAwake !== 'off') === on : state.keepRunning === on
  })
}

let count = 0
const pass = (name, detail) => { count++; console.log(`PASS ${name} — ${detail}`) }

const LONG = `slow ${'word '.repeat(100)}`

async function work() {
  const it = profile()
  const { app, page, pid } = await it.launch()
  await it.turn(page, 'slow one two three four five six')
  await sleep(2_500)
  assert.equal(helperOf(pid), null)
  await toggle(page, 'keep-awake', true)
  const helper = await awake(pid)
  assert.equal((await background(page)).keepAwake, 'on')
  if (shots) {
    await page.getByTestId('keep-awake').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(shots, 'on.png') })
  }
  pass('work', `nothing while off; with the setting on, helper ${helper} of runtime ${pid} blocks idle sleep and not the display`)

  await it.terminal(page)
  await it.turn(page, 'approval please', 'ask')
  const approvals = () => page.evaluate(() => window.agentkeeper.approvals.list('local'))
  await until('the approval', async () => (await approvals()).length === 1)
  await sleep(1_000)
  assert.equal(helperOf(pid), helper, 'the helper was replaced between turns')
  await released(pid, helper, 40_000)
  assert.equal((await approvals()).length, 1)
  pass('waiting', 'one helper for two turns; gone while a session waits for an approval and a terminal is open')

  await it.turn(page, LONG)
  const second = await awake(pid)
  await app.close()
  await released(pid, second)
  assert(!alive(pid))
  pass('quit', `quitting mid-turn ended runtime ${pid} and helper ${second}`)
}

async function endings() {
  const it = profile()
  let { app, page, pid } = await it.launch()
  await toggle(page, 'keep-awake', true)
  await sleep(2_500)
  assert.equal(helperOf(pid), null, 'awake without work')
  await it.turn(page, LONG)
  let helper = await awake(pid)
  await toggle(page, 'keep-awake', false)
  await released(pid, helper, 2_000)
  pass('off', `turning the setting off mid-turn ended helper ${helper} at once; none ran before there was work`)

  await toggle(page, 'keep-awake', true)
  helper = await awake(pid)
  process.kill(pid, 'SIGKILL')
  await released(pid, helper)
  const crashed = pid
  pid = await it.runtime(page, crashed)
  pass('crash', `kill -9 of runtime ${crashed} ended helper ${helper}`)

  await toggle(page, 'keep-running', true)
  assert.equal((await background(page)).keepAwake, 'on', 'the new runtime does not know the setting')
  await it.turn(page, 'slow one two three four five six seven eight')
  helper = await awake(pid)
  await app.close()
  await sleep(3_000)
  assert(alive(pid) && alive(helper), 'not awake with the app closed')
  await released(pid, helper, 45_000)
  assert(alive(pid))
  pass('app-closed', `with the app closed, runtime ${pid} kept helper ${helper} until its turn was over`)

  const kept = pid
  ;({ app, page, pid } = await it.launch())
  assert.equal(pid, kept)
  await it.turn(page, LONG)
  helper = await awake(pid)
  process.kill(helper, 'SIGKILL')
  await page.evaluate(() => { location.hash = '#/settings/general' })
  await page.getByTestId('keep-awake-unavailable').waitFor({ timeout: 10_000 })
  await sleep(5_000)
  assert.equal(helperOf(pid), null, 'started again right away')
  if (shots) {
    await page.getByTestId('keep-awake-unavailable').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(shots, 'unavailable.png') })
  }
  pass('failure', 'a helper that dies shows as unavailable and is not started again right away')
  await page.evaluate(() => window.agentkeeper.runtime.quitAndStop()).catch(() => {})
  await until('the runtime to stop', () => !alive(pid))
}

Promise.allSettled([work(), endings()]).then(async (results) => {
  for (const result of results) if (result.status === 'rejected') { console.error(result.reason); process.exitCode = 1 }
  if (!process.exitCode) console.log(`${count} checks passed`)
  for (const app of apps) await Promise.race([app.close().catch(() => {}), sleep(5_000)])
  for (const pid of runtimes) if (alive(pid)) { console.error(`cleaning up runtime ${pid}`); try { process.kill(pid, 'SIGKILL') } catch { /* Already gone. */ } }
  await sleep(500)
  for (const folder of folders) fs.rmSync(folder, { recursive: true, force: true })
  process.exit()
})
