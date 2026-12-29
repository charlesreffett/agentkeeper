require('./background.cjs')
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const { execFileSync, spawn } = require('node:child_process')
const { createHmac, randomBytes } = require('node:crypto')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const readline = require('node:readline')
// Run after pnpm build from apps/desktop. Quits, kills, and relaunches the real
// app with "keep agents running" off and on, and checks which runtime is left,
// that turns finish without a window, and what happens to an older runtime.
// --shots=<dir> keeps screenshots.
const shots = process.argv.find((a) => a.startsWith('--shots='))?.slice(8)
if (shots) fs.mkdirSync(shots, { recursive: true })

const root = path.resolve(__dirname, '..')
const executablePath = require('electron')
const data = fs.realpathSync(fs.mkdtempSync('/tmp/ak-keep-'))
const userData = path.join(data, 'app')
const runtimeDir = path.join(userData, 'runtime')
const project = path.join(data, 'project')
const stubSessions = path.join(os.homedir(), '.agentkeeper-stub', 'sessions', fs.realpathSync(data).replaceAll('/', '-') + '-project')
const spawned = new Set()
let current = null

// Answers the native dialogs a launch may show, which come before the first window.
const dialogs = path.join(data, 'dialogs.log')
const hook = path.join(data, 'hook.cjs')
fs.writeFileSync(hook, `
const { dialog } = require('electron')
const answer = process.env.AK_E2E_ANSWER
dialog.showMessageBox = async (...args) => {
  const options = args.at(-1)
  require('node:fs').appendFileSync(${JSON.stringify(dialogs)}, JSON.stringify({ message: options.message, detail: options.detail, buttons: options.buttons }) + '\\n')
  return { response: options.buttons.indexOf(answer), checkboxChecked: false }
}
`)
const dialogsShown = () => (fs.existsSync(dialogs) ? fs.readFileSync(dialogs, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [])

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
const lock = () => { try { return JSON.parse(fs.readFileSync(path.join(runtimeDir, 'agentkeeperd.lock'), 'utf8')) } catch { return null } }

const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
})
async function environment(extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_|npm_|AGENTKEEPER_)/.test(k)))
  return {
    ...env, AGENTKEEPER_USER_DATA_DIR: userData, AGENTKEEPER_DEBUG_PORT: String(await freePort()),
    AGENTKEEPER_STUB_HARNESS: '1', AGENTKEEPER_STUB_DELAY_MS: '25', AGENTKEEPER_LAB_METHODS: '1',
    AGENTKEEPER_BACKGROUND: process.env.AGENTKEEPER_BACKGROUND, ...extra,
  }
}

async function launch() {
  const app = await _electron.launch({ executablePath, args: ['-r', hook, '--disable-renderer-backgrounding', root], env: await environment(), timeout: 60_000 })
  const page = await app.firstWindow()
  await page.waitForFunction(() => !!window.agentkeeper, null, { timeout: 30_000 })
  const local = await until('the local runtime', () => page.evaluate(async () => (await window.agentkeeper.runtime.list()).find((r) => r.kind === 'local' && r.state === 'connected' && r.background) ?? null))
  spawned.add(local.runtime.pid)
  current = page
  return { app, page, local, pid: local.runtime.pid }
}

/** An app that is expected to quit by itself before it opens a window. */
async function launchUntilExit(answer) {
  const child = spawn(executablePath, ['-r', hook, root], { env: await environment({ AK_E2E_ANSWER: answer }), stdio: 'ignore' })
  const timer = setTimeout(() => child.kill('SIGKILL'), 40_000)
  const code = await new Promise((resolve) => child.once('exit', resolve))
  clearTimeout(timer)
  return code
}

async function kill(app) {
  const child = app.process()
  const exited = new Promise((resolve) => child.once('exit', resolve))
  child.kill('SIGKILL')
  await exited
}

const startTurn = (page, prompt) => page.evaluate(async ({ prompt: text, dir }) => {
  const { path: projectPath } = await window.agentkeeper.projects.add(`local~${dir}`)
  return window.agentkeeper.sessions.start({ projectPath, initialPrompt: text, harnessId: 'stub', model: 'stub' })
}, { prompt, dir: project })

const replies = (word) => (fs.existsSync(stubSessions) ? fs.readdirSync(stubSessions) : [])
  .flatMap((file) => fs.readFileSync(path.join(stubSessions, file), 'utf8').trim().split('\n').map((line) => JSON.parse(line)))
  .filter((line) => line.type === 'assistant' && line.message.content[0].text.includes(word))

async function keepRunning(page, on) {
  await page.evaluate(() => { location.hash = '#/settings/general' })
  const toggle = page.getByTestId('keep-running')
  await toggle.waitFor()
  if ((await toggle.getAttribute('aria-checked') === 'true') !== on) await toggle.click()
  await until('the runtime to take the setting', () => page.evaluate(async (want) => (await window.agentkeeper.runtime.list())[0].background?.keepRunning === want, on))
  await until('the switch to show the setting', async () => (await toggle.getAttribute('aria-checked') === 'true') === on, 5_000)
  await sleep(300)
  return (await page.getByTestId('background-state').innerText()).trim()
}

/** A client without the desktop's capabilities, for when no app is open. */
async function rawClient(protocol) {
  const { socketPath } = lock()
  const token = fs.readFileSync(path.join(runtimeDir, 'agentkeeperd.token'), 'utf8').trim()
  const socket = net.connect(socketPath)
  const waiting = new Map()
  let next = 1
  readline.createInterface({ input: socket }).on('line', (line) => {
    const { id, result, error } = JSON.parse(line)
    const entry = waiting.get(id)
    waiting.delete(id)
    if (error) entry?.reject(new Error(error.message))
    else entry?.resolve(result)
  })
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = next++
    waiting.set(id, { resolve, reject })
    socket.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
  const nonce = randomBytes(32).toString('hex')
  const challenge = await request('runtime.challenge', { nonce })
  await request('runtime.hello', { proof: clientProof(token, nonce, challenge.nonce), protocol: protocol ?? challenge.protocol, client: { name: 'e2e', capabilities: [] } })
  return { request, close: () => socket.destroy() }
}
// As apps/desktop/runtime/src/auth.ts.
function clientProof(token, clientNonce, serverNonce) {
  return createHmac('sha256', token).update(`agentkeeperd/client\n${clientNonce}\n${serverNonce}`).digest('hex')
}

let count = 0
const pass = (name, detail) => { count++; console.log(`PASS ${name} — ${detail}`) }

async function main() {
  fs.mkdirSync(project)
  execFileSync('git', ['init', '-q', project])

  let { app, page, pid, local } = await launch()
  assert.deepEqual([local.background.managed, local.background.keepRunning], [true, false])
  await startTurn(page, 'slow offquit')
  await until('the turn to start', async () => (await rawStatus()).work.sessions === 1)
  await app.close()
  await until('the runtime to stop', () => !alive(pid), 10_000)
  assert.equal(lock(), null)
  pass('off-quit', `runtime ${pid} stopped with the app, mid-turn, and released its lock`)

  ;({ app, page, pid } = await launch())
  await kill(app)
  await until('the runtime to stop', () => !alive(pid), 10_000)
  pass('off-kill', `kill -9 of the app left no runtime (${pid})`)

  ;({ app, page, pid } = await launch())
  const state = await keepRunning(page, true)
  assert(state.includes(`process ${pid}`), state)
  if (shots) await page.screenshot({ path: path.join(shots, 'keep-running.png') })
  const short = await startTurn(page, 'slow shortturn')
  const long = await startTurn(page, 'slow long turn one two three four five six seven eight nine ten eleven twelve')
  await until('both turns to start', async () => (await rawStatus()).work.sessions === 2)
  await app.close()
  assert(alive(pid), 'the runtime stopped although it was set to keep running')
  assert.equal(replies('shortturn').length, 0, 'the turn ended before the app did')
  await until('the turn to finish without an app', () => replies('shortturn').length === 1)
  const raw = await rawClient()
  await assert.rejects(raw.request('lab.browserTool', [short.replace('local~', ''), 'browser_open', { url: 'http://localhost:1' }]), /No tool browser_open/)
  raw.close()
  pass('on-quit', `"${state}" The app is gone, runtime ${pid} finished the turn, and agents are offered no browser tools`)

  const kept = pid
  ;({ app, page, pid } = await launch())
  assert.equal(pid, kept)
  const words = await page.evaluate(async (id) => {
    let seen = 0
    window.agentkeeper.sessions.onEvent((event) => { if (event.sessionId === id) seen++ })
    await new Promise((resolve) => setTimeout(resolve, 1500))
    return seen
  }, long)
  assert(words > 3, `the running turn does not stream after a relaunch (${words} events)`)
  await page.evaluate((id) => { location.hash = `#/sessions/${encodeURIComponent(id)}` }, short)
  await page.getByText('slow shortturn stub reply').first().waitFor({ timeout: 15_000 })
  await page.evaluate((id) => { location.hash = `#/sessions/${encodeURIComponent(id)}` }, long)
  await until('the long turn to finish', () => replies('eleven').length === 1, 60_000)
  await page.getByText('eleven twelve stub reply').first().waitFor({ timeout: 15_000 })
  const statuses = await until('both sessions to settle', () => page.evaluate(async (ids) => {
    const found = await Promise.all(ids.map((id) => window.agentkeeper.sessions.getByLocalId(id)))
    return found.every((s) => !['starting', 'running'].includes(s.status)) && found.map((s) => s.status)
  }, [short, long]))
  if (shots) await page.screenshot({ path: path.join(shots, 'relaunched.png') })
  assert.deepEqual(dialogsShown(), [])
  pass('on-relaunch', `attached to the same runtime ${pid}; one turn had finished, the other kept streaming and finished (${statuses.join(', ')})`)

  await startTurn(page, 'slow crashturn')
  await until('the turn to start', async () => (await rawStatus()).work.sessions === 1)
  await kill(app)
  await until('the turn to finish after the crash', () => replies('crashturn').length === 1)
  assert(alive(pid))
  ;({ app, page, pid } = await launch())
  assert.equal(pid, kept)
  pass('on-kill', `kill -9 of the app left runtime ${pid} working, and the next launch attached to it`)

  await keepRunning(page, false)
  assert.equal(lock().pid, kept, 'changing the setting restarted the runtime')
  await kill(app)
  await until('the attached runtime to stop', () => !alive(kept), 10_000)
  pass('off-kill-attached', `turned off without a restart; kill -9 of an app that had only attached left no runtime (${kept})`)

  ;({ app, page, pid } = await launch())
  await keepRunning(page, true)
  const window = await app.evaluate(({ Menu }) => {
    const labels = []
    const walk = (items) => items.forEach((item) => { labels.push(item.label); if (item.submenu) walk(item.submenu.items) })
    walk(Menu.getApplicationMenu().items)
    return labels
  })
  assert(window.includes('Quit and Stop Agents'), 'the menu has no way to stop the runtime')
  const child = app.process()
  await page.getByTestId('quit-and-stop').click()
  await until('the app to quit', () => child.exitCode !== null || child.signalCode !== null)
  await until('the runtime to stop', () => !alive(pid), 10_000)
  pass('stop-command', `Quit and stop agents ended the app and runtime ${pid} with the setting still on`)

  const older = await startDaemon({ AGENTKEEPER_RUNTIME_VERSION: '0.0.1' })
  ;({ app, page, pid, local } = await launch())
  assert.notEqual(pid, older)
  assert.notEqual(local.runtime.version, '0.0.1')
  assert(!alive(older))
  assert.deepEqual(dialogsShown(), [])
  await app.close()
  process.kill(pid, 'SIGTERM')
  await until('the runtime to stop', () => !alive(pid), 10_000)
  pass('older-idle', `runtime 0.0.1 had nothing running and was replaced by ${local.runtime.version} without a question`)

  const foreign = await startDaemon({ AGENTKEEPER_RUNTIME_VERSION: '99.0.0', AGENTKEEPER_RUNTIME_PROTOCOL_OVERRIDE: '99' })
  const driver = await rawClient()
  const session = await driver.request('session:start', [{ projectPath: project, initialPrompt: 'slow foreignturn', harnessId: 'stub', model: 'stub' }])
  await until('the turn to start', async () => (await driver.request('runtime.status')).work.sessions === 1)
  assert.equal(await launchUntilExit('Quit'), 0)
  const [asked] = dialogsShown()
  assert(asked.message.includes('99.0.0') && asked.detail.includes('Sessions at work: 1'), JSON.stringify(asked))
  assert(alive(foreign), 'quitting stopped the runtime')
  await until('its turn to finish', () => replies('foreignturn').length === 1)
  await driver.request('session:start', [{ projectPath: project, initialPrompt: 'slow another', harnessId: 'stub', model: 'stub' }])
  driver.close()
  process.env.AK_E2E_ANSWER = 'Stop it and restart'
  ;({ app, page, pid } = await launch())
  assert(!alive(foreign))
  assert.notEqual(pid, foreign)
  assert(await page.evaluate((id) => window.agentkeeper.sessions.getByLocalId(`local~${id}`), session), 'the session of the replaced runtime is gone')
  assert.equal(dialogsShown().length, 2)
  pass('incompatible-busy', `"${asked.message}" Quit left ${foreign} working; choosing to stop it started ${pid} with its sessions`)
  await page.evaluate(() => window.agentkeeper.runtime.quitAndStop()).catch(() => {})
  await until('the runtime to stop', () => !alive(pid), 10_000)
  console.log(`${count} checks passed`)
}

async function rawStatus() {
  const client = await rawClient()
  try { return await client.request('runtime.status') } finally { client.close() }
}

/** A runtime as an app of another version would have left it. */
async function startDaemon(extra) {
  const child = spawn(executablePath, [path.join(root, 'out/main/agentkeeperd.js')], {
    env: await environment({
      ELECTRON_RUN_AS_NODE: '1', AGENTKEEPER_RUNTIME_USER_DATA: userData, AGENTKEEPER_RUNTIME_TEMP: os.tmpdir(), AGENTKEEPER_RUNTIME_PACKAGED: '0',
      AGENTKEEPER_RUNTIME_LOCAL_DESKTOP: '1', AGENTKEEPER_RUNTIME_KEEP_RUNNING: '1', ...extra,
    }),
    detached: true, stdio: ['ignore', 'pipe', 'ignore'],
  })
  spawned.add(child.pid)
  await new Promise((resolve, reject) => {
    child.once('exit', () => reject(new Error('the daemon exited')))
    readline.createInterface({ input: child.stdout }).on('line', (line) => { if (line.startsWith('agentkeeperd:ready')) resolve() })
  })
  return child.pid
}

main().catch(async (error) => {
  console.error(error)
  if (shots && current) await current.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => {})
  process.exitCode = 1 }).finally(async () => {
  for (const pid of spawned) if (alive(pid)) { console.error(`cleaning up runtime ${pid}`); try { process.kill(pid, 'SIGKILL') } catch { /* Already gone. */ } }
  await sleep(300)
  if (process.exitCode && fs.existsSync(path.join(runtimeDir, 'agentkeeperd.log'))) console.error(fs.readFileSync(path.join(runtimeDir, 'agentkeeperd.log'), 'utf8').slice(-3000))
  fs.rmSync(data, { recursive: true, force: true })
  fs.rmSync(stubSessions, { recursive: true, force: true })
  process.exit()
})
