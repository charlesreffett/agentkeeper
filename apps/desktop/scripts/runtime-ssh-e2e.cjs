require('./background.cjs')
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
// Run after pnpm build from apps/desktop, with the runtime lab up
// (scripts/runtime-lab/lab.sh start). Drives this computer and two runtimes of
// one lab account (its default profile and `work`) from a single window, so
// both servers have the same paths, and starts sessions with the same raw id
// on all three. Then drops one server mid-session.
// --target=<host> picks another lab host; --shots=<dir> keeps screenshots.
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const target = arg('target') ?? 'lab-alice'
const user = target.replace(/^lab-(sd-)?/, '')
const shots = arg('shots')
if (shots) fs.mkdirSync(shots, { recursive: true })
const lab = process.env.AGENTKEEPER_LAB_NAME
const sshConfig = path.resolve(__dirname, '../../../scripts/runtime-lab', lab && lab !== 'agentkeeper-lab' ? `.state-${lab}` : '.state', 'ssh_config')
assert(fs.existsSync(sshConfig), `no lab ssh_config at ${sshConfig}; run lab.sh start first`)

// Short, because the app's sockets live in here and socket paths are limited to 104 bytes.
const data = fs.realpathSync(fs.mkdtempSync('/tmp/ak-e2e-'))
const ALPHA = 'Alpha'
const BETA = 'Beta'
// The desktop runs plain `ssh`. This wrapper points it at the lab's config, and
// lets the script cut one connection: kill its process and refuse new ones.
const bin = path.join(data, 'bin')
fs.mkdirSync(bin)
fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/sh
case "$*" in *work*) name=${BETA} ;; *) name=${ALPHA} ;; esac
if [ -e '${data}'/cut-$name ]; then echo "e2e: $name is cut off" >&2; exit 255; fi
if [ -e '${data}'/deny-$name ]; then echo 'lab: Permission denied (publickey).' >&2; exit 255; fi
echo $$ >> '${data}'/$name.pids
exec /usr/bin/ssh -F '${sshConfig}' "$@"
`, { mode: 0o755 })
const cutFile = (name) => path.join(data, `cut-${name}`)
function signal(name, kind) {
  for (const pid of fs.readFileSync(path.join(data, `${name}.pids`), 'utf8').trim().split('\n')) {
    try { process.kill(Number(pid), kind) } catch { /* Already gone. */ }
  }
}
function cut(name) {
  fs.writeFileSync(cutFile(name), '')
  signal(name, 'SIGKILL')
}

// Copies of one repository on both machines. The servers' copy gets its remote
// after it was added as a project. The remote is never contacted.
const REMOTE = 'https://git.invalid/lab/linked.git'
const serverRoot = `agentkeeper-e2e-${path.basename(data).slice(-6)}`
const serverProject = `/home/${user}/${serverRoot}/linked`
const localProject = path.join(data, 'linked')
const onServer = (command) => execFileSync('/usr/bin/ssh', ['-F', sshConfig, target, command], { encoding: 'utf8' })
const makeRepo = (dir) => `git init -q "${dir}" && cd "${dir}" && git -c user.name=e2e -c user.email=e2e@lab.invalid commit -q --allow-empty -m init`

const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
})

async function waitFor(page, what, fn, arg, timeout = 30_000) {
  const deadline = Date.now() + timeout
  let last
  while (Date.now() < deadline) {
    let threw = false
    last = await page.evaluate(fn, arg).catch((error) => { threw = true; return String(error) })
    if (last && !threw) return last
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`timed out waiting for ${what}; last value ${JSON.stringify(last)}`)
}

const executablePath = path.resolve(__dirname, '../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
async function launchEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ELECTRON_') && !k.startsWith('npm_')))
  return {
    ...env,
    PATH: `${bin}:${env.PATH}`,
    AGENTKEEPER_USER_DATA_DIR: path.join(data, 'app'),
    AGENTKEEPER_DEBUG_PORT: String(await freePort()),
    AGENTKEEPER_STUB_HARNESS: '1',
  }
}

async function launch() {
  // A window covered by others stops rendering, and clicks wait for a frame.
  const args = ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', path.resolve(__dirname, '..')]
  const app = await _electron.launch({ executablePath, args, env: await launchEnv(), timeout: 60_000 })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => !!window.agentkeeper, null, { timeout: 30_000 })
  return { app, page }
}

const connected = (page, label, timeout = 60_000) => waitFor(page, `${label} to connect`, async (name) =>
  (await window.agentkeeper.runtime.list()).find((r) => (name ? r.label === name : r.kind === 'local') && r.state === 'connected') ?? null, label, timeout)

// A project starts with its five most recent sessions. Both profiles belong to
// one account, so each also lists the other's transcripts.
async function showAllSessions(page) {
  const more = page.getByRole('button', { name: 'Show more' })
  while (await more.count()) await more.first().click()
}

async function main() {
  execFileSync('/bin/sh', ['-c', `${makeRepo(localProject)} && git remote add origin ${REMOTE}`])
  onServer(makeRepo(serverProject))
  let { app, page } = await launch()
  let count = 0
  const pass = (name, detail) => { count++; console.log(`PASS ${name} — ${detail}`) }
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }) }
  try {
    const local = await connected(page, null)
    pass('local-runtime', `${local.label} (pid ${local.runtime.pid})`)

    const second = spawnSync(executablePath, [path.resolve(__dirname, '..')], { env: await launchEnv(), encoding: 'utf8', timeout: 30_000 })
    const owner = /Another AgentKeeper.*/.exec(`${second.stdout}${second.stderr}`)?.[0] ?? ''
    assert(owner.includes(`pid ${app.process().pid}`), `second instance said: ${second.stdout}${second.stderr}`)
    pass('second-instance-names-owner', owner)

    // A session on this computer has to live through everything that follows.
    const localRef = await page.evaluate((p) => window.agentkeeper.projects.add(`local~${p}`).then((x) => x.path), localProject)
    await page.evaluate(() => {
      window.__sameWindow = true
      window.__events = []
      window.agentkeeper.sessions.onEvent((e) => window.__events.push(e))
    })
    const longRunning = await page.evaluate((projectPath) => window.agentkeeper.sessions.start({
      projectPath, initialPrompt: 'slow slow one two three four five six seven', harnessId: 'stub', model: 'stub',
    }), localRef)

    await page.evaluate(() => { location.hash = '#/settings/machines' })
    const addServer = async (name, fields) => {
      await page.getByTestId('runtime-add').click()
      await page.getByTestId('runtime-method-ssh').click()
      for (const [field, value] of Object.entries({ name, ...fields })) await page.getByTestId(`runtime-${field}`).fill(value)
      await page.getByTestId('runtime-save').click()
    }
    await addServer(ALPHA, { target })
    await page.getByTestId('runtime-form').waitFor({ state: 'hidden', timeout: 15_000 })
    await addServer(BETA, { target, profile: 'work' })
    const alpha = await connected(page, ALPHA)
    const beta = await connected(page, BETA)
    const still = await connected(page, null)
    assert.equal(still.runtime.pid, local.runtime.pid, 'adding servers restarted the local runtime')
    assert.equal(await page.evaluate(() => window.__sameWindow), true, 'adding servers reloaded the window')
    const chunks = await page.evaluate((id) => window.__events.filter((e) => e.sessionId === id).length, longRunning)
    await waitFor(page, 'the local session to keep streaming', ({ id, n }) => window.__events.filter((e) => e.sessionId === id).length > n, { id: longRunning, n: chunks })
    await page.locator('[data-testid=runtime-row][data-state=connected]').nth(2).waitFor()
    await shot('servers')
    pass('add-two-servers', `${alpha.id} and ${beta.id} next to ${local.label}; same local pid, same window, local session still streaming`)

    await addServer('Again', { target })
    await page.getByTestId('runtime-form-error').waitFor({ timeout: 10_000 })
    pass('duplicate-refused', (await page.getByTestId('runtime-form-error').innerText()).trim())
    await page.getByTestId('runtime-form').getByRole('button', { name: 'Cancel' }).click()

    // Add the project on Alpha the way a user would, from the project manager.
    await page.evaluate(() => { location.hash = '#/sessions' })
    await page.getByRole('button', { name: 'New session' }).first().click()
    await page.getByTestId('launch-project').click()
    await page.getByTestId('launch-manage-projects').click()
    await page.getByTestId('project-runtime').selectOption(alpha.id)
    await page.getByTestId('project-open').click()
    const prompt = page.getByTestId('remote-folder-dialog')
    await prompt.waitFor({ timeout: 10_000 })
    assert((await prompt.innerText()).includes(ALPHA), 'prompt does not name the machine')
    await page.getByTestId('remote-folder-path').fill(`/home/${user}/does-not-exist`)
    await page.getByTestId('remote-folder-confirm').click()
    assert.match(await page.getByTestId('remote-folder-error').innerText({ timeout: 10_000 }), /does not exist/)
    await page.getByTestId('remote-folder-path').fill(`~/${serverRoot}/linked`)
    await page.getByTestId('remote-folder-confirm').click()
    await prompt.waitFor({ state: 'hidden', timeout: 15_000 })
    const alphaRef = `${alpha.id}~${serverProject}`
    const betaRef = `${beta.id}~${serverProject}`
    await waitFor(page, 'the project on Alpha', async ({ id, ref }) => (await window.agentkeeper.projects.list(id)).some((p) => p.path === ref), { id: alpha.id, ref: alphaRef })
    assert(!(await page.evaluate((id) => window.agentkeeper.projects.list(id), beta.id)).some((p) => p.path === betaRef), 'project appeared on Beta too')
    await page.evaluate((ref) => window.agentkeeper.projects.add(ref), betaRef)
    await page.keyboard.press('Escape')
    pass('same-path-on-two-servers', `${serverProject} added on ${ALPHA} from the UI, then on ${BETA}`)

    // One entry for the three clones, and Run on picks the machine.
    await page.reload()
    await page.waitForFunction(() => !!window.agentkeeper)
    await page.evaluate(() => {
      window.__events = []
      window.agentkeeper.sessions.onEvent((e) => window.__events.push(e))
      location.hash = '#/sessions'
    })
    // Opening Sessions already gives an empty draft.
    await page.getByTestId('launch-project').click()
    const entry = page.getByRole('dialog').getByRole('button').filter({ hasText: 'linked' })
    const entries = (n) => page.waitForFunction((want) => [...document.querySelectorAll('[role=dialog] button')].filter((b) => b.textContent.includes('linked')).length === want, n, { timeout: 10_000 })
    await entries(3)
    // The window hears about a remote that was added later, and links the copies without a reload.
    await page.evaluate(() => { window.__changed = []; window.agentkeeper.projects.onChanged((id) => window.__changed.push(id)) })
    onServer(`git -C "${serverProject}" remote add origin https://bot:secret@${REMOTE.slice('https://'.length)}`)
    await waitFor(page, 'both servers to report the new remote', async (ids) => {
      await Promise.all(ids.map((id) => window.agentkeeper.projects.list(id)))
      return ids.every((id) => window.__changed.includes(id))
    }, [alpha.id, beta.id], 45_000)
    await entries(1)
    const remotes = await page.evaluate(async (ref) => (await window.agentkeeper.projects.list(ref.split('~')[0])).find((p) => p.path === ref).remotes, alphaRef)
    assert.deepEqual(remotes, [{ name: 'origin', url: REMOTE }])
    pass('remote-added-later', `the copies on ${ALPHA} and ${BETA} joined the local one in the open window; no credentials in ${remotes[0].url}`)
    await entry.click()
    await page.getByTestId('launch-run-on').click()
    assert.equal(await page.locator('[data-run-on]').count(), 3)
    await shot('run-on')
    // While the new machine is slow to answer, the draft is still on this computer and must not start.
    const composer = page.locator('textarea').first()
    assert.equal(await composer.isEnabled(), true)
    signal(BETA, 'SIGSTOP')
    try {
      await page.locator(`[data-run-on="${beta.id}"]`).click()
      await page.getByTestId('launch-run-on').filter({ hasText: BETA }).waitFor({ timeout: 10_000 })
      assert.equal(await composer.isDisabled(), true, 'a draft can be sent before it has moved')
      assert(!decodeURIComponent(await page.evaluate(() => location.hash)).includes(`${beta.id}~`), 'the draft moved while the server was paused')
    } finally {
      signal(BETA, 'SIGCONT')
    }
    await page.waitForFunction((id) => decodeURIComponent(location.hash).includes(`${id}~`), beta.id, { timeout: 10_000 })
    await page.getByTestId('launch-run-on').filter({ hasText: BETA }).waitFor({ timeout: 10_000 })
    await page.getByTestId('launch-project').filter({ hasText: 'linked' }).waitFor({ timeout: 10_000 })
    await page.waitForFunction(() => document.querySelector('textarea')?.disabled === false, null, { timeout: 10_000 })
    pass('run-on', `one linked project with three copies; the draft moved to ${BETA}`)

    // The same raw id everywhere, all waiting for approval at once.
    const raw = randomUUID()
    const machines = [
      { id: 'local', label: local.label, project: localRef, who: os.userInfo().username },
      { id: alpha.id, label: ALPHA, project: alphaRef, who: user },
      { id: beta.id, label: BETA, project: betaRef, who: user },
    ]
    const started = await page.evaluate(({ raw: id, list }) => Promise.all(list.map((m) => window.agentkeeper.sessions.start({
      localId: `${m.id}~${id}`, projectPath: m.project, initialPrompt: `please run approval on ${m.label}`, harnessId: 'stub', model: 'stub', permissionMode: 'ask',
    }))), { raw, list: machines })
    assert.deepEqual(started, machines.map((m) => `${m.id}~${raw}`))
    const pendingOn = (m) => waitFor(page, `an approval on ${m.label}`, async ({ id, sessionLocalId }) =>
      (await window.agentkeeper.approvals.list(id, { sessionLocalId })).find((a) => a.status === 'pending') ?? null, { id: m.id, sessionLocalId: `${m.id}~${raw}` })
    const approvals = await Promise.all(machines.map(pendingOn))
    await page.getByRole('button', { name: /inbox/i }).first().click()
    await page.waitForFunction(() => document.querySelectorAll('[role=dialog] article').length === 3, null, { timeout: 15_000 })
    const inbox = await page.getByRole('dialog').innerText()
    for (const m of machines) assert(inbox.includes(m.label), `Inbox does not name ${m.label}`)
    await shot('inbox')
    // Decide Beta's from the Inbox; the sessions with the same id must keep waiting.
    await page.getByRole('dialog').getByRole('listitem').filter({ hasText: BETA }).getByRole('button', { name: 'Allow', exact: true }).click()
    const answered = (m) => waitFor(page, `whoami from ${m.label}`, ({ id, who }) =>
      window.__events.some((e) => e.sessionId === id && JSON.stringify(e).includes(`whoami: ${who}`)), { id: `${m.id}~${raw}`, who: m.who })
    await answered(machines[2])
    for (const m of machines.slice(0, 2)) assert.equal((await pendingOn(m)).status, 'pending')
    await page.keyboard.press('Escape')
    await page.evaluate((id) => window.agentkeeper.approvals.decide({ id, optionId: 'allow' }), approvals[0].id)
    await answered(machines[0])
    assert.equal((await pendingOn(machines[1])).id, approvals[1].id)
    pass('same-raw-id-three-times', `session ${raw} on ${machines.map((m) => m.label).join(', ')}; each approval ran on its own machine`)

    const wrong = await page.evaluate((id) => window.agentkeeper.sessions.getByLocalId(id).then(() => null, (e) => e.message), raw)
    assert(wrong, 'a raw id without a machine was accepted')
    pass('raw-id-refused', wrong.replace(/^Error invoking remote method '[^']+': /, ''))

    // Drop Alpha in the middle of a turn, with its approval still open.
    const mid = await page.evaluate((list) => Promise.all(list.map((m) => window.agentkeeper.sessions.start({
      projectPath: m.project, initialPrompt: 'slow one two three four', harnessId: 'stub', model: 'stub',
    }))), machines.slice(1))
    const seen = (id) => page.evaluate((s) => window.__events.filter((e) => e.sessionId === s).length, id)
    for (const id of mid) await waitFor(page, `${id} to stream`, (s) => window.__events.filter((e) => e.sessionId === s).length > 3, id)
    await page.evaluate((id) => { location.hash = `#/sessions/${encodeURIComponent(id)}` }, mid[0])
    cut(ALPHA)
    await waitFor(page, 'Alpha to be reported down', async (id) => (await window.agentkeeper.runtime.list()).find((r) => r.id === id)?.state !== 'connected', alpha.id)
    await page.getByTestId('session-offline').waitFor({ timeout: 10_000 })
    await showAllSessions(page)
    await page.locator(`[data-testid=session-row][data-session-id="${alpha.id}~${raw}"][data-offline]`).waitFor({ timeout: 10_000 })
    assert.equal(await page.locator(`[data-testid=session-row][data-session-id="${beta.id}~${raw}"][data-offline]`).count(), 0)
    assert.equal(await page.locator(`[data-testid=session-row][data-session-id="local~${raw}"][data-offline]`).count(), 0)
    const known = await page.evaluate((id) => window.agentkeeper.projects.list(id), alpha.id)
    assert(known.some((p) => p.path === alphaRef), 'the last known projects of Alpha are gone')
    const refused = await page.evaluate((id) => window.agentkeeper.approvals.decide({ id, optionId: 'allow' }).then(() => null, (e) => e.message), approvals[1].id)
    assert(refused, 'a decision for a disconnected machine was accepted')
    const before = await seen(mid[1])
    const lost = await seen(mid[0])
    await new Promise((r) => setTimeout(r, 1500))
    assert(await seen(mid[1]) > before, 'Beta stopped streaming when Alpha was cut')
    assert.equal(await seen(mid[0]), lost, 'Alpha still streams')
    const stillWorks = await page.evaluate((p) => window.agentkeeper.sessions.start({ projectPath: p, initialPrompt: 'hello', harnessId: 'stub', model: 'stub' }), betaRef)
    await waitFor(page, 'a new session on Beta', (s) => window.__events.some((e) => e.sessionId === s && JSON.stringify(e).includes('hello')), stillWorks)
    assert.equal((await connected(page, null)).runtime.pid, local.runtime.pid)
    await shot('alpha-down')
    pass('drop-one-mid-session', `${ALPHA} is marked disconnected and refuses changes ("${refused.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}"); ${BETA} kept streaming and started another session`)

    fs.rmSync(cutFile(ALPHA))
    await page.evaluate((id) => window.agentkeeper.runtime.reconnect(id), alpha.id)
    await connected(page, ALPHA)
    await page.getByTestId('session-offline').waitFor({ state: 'hidden', timeout: 10_000 })
    await waitFor(page, 'missed events from Alpha', ({ id, n }) => window.__events.filter((e) => e.sessionId === id).length > n, { id: mid[0], n: lost })
    await page.evaluate((id) => window.agentkeeper.approvals.decide({ id, optionId: 'allow' }), approvals[1].id)
    await answered(machines[1])
    pass('reconnect-catches-up', `${ALPHA} replayed the turn it kept running, and its approval was still there to allow`)

    const pidOf = async (label) => (await connected(page, label)).runtime.pid
    const alphaPid = await pidOf(ALPHA)
    const betaPid = await pidOf(BETA)
    onServer(`kill -9 ${alphaPid}`)
    const alphaPidNow = await waitFor(page, 'a new runtime for Alpha', async ({ id, pid }) => {
      const info = (await window.agentkeeper.runtime.list()).find((r) => r.id === id)
      return info.state === 'connected' && info.runtime.pid !== pid && info.runtime.pid
    }, { id: alpha.id, pid: alphaPid }, 45_000)
    assert(await page.evaluate((id) => window.agentkeeper.sessions.getByLocalId(id), `${alpha.id}~${raw}`), 'session missing after the runtime was killed')
    await app.evaluate(({ powerMonitor }) => { powerMonitor.emit('resume') })
    await new Promise((r) => setTimeout(r, 1_000))
    assert.deepEqual([await pidOf(null), await pidOf(ALPHA), await pidOf(BETA)], [local.runtime.pid, alphaPidNow, betaPid])
    pass('reconnects-after-runtime-kill', `${ALPHA} pid ${alphaPid} → ${alphaPidNow}, session kept; ${BETA} kept pid ${betaPid}; waking the computer changed nothing`)

    fs.writeFileSync(path.join(data, `deny-${ALPHA}`), '')
    onServer('agentkeeperd stop')
    const denied = await waitFor(page, 'Alpha to stop retrying', async (id) =>
      (await window.agentkeeper.runtime.list()).find((r) => r.id === id && r.state === 'failed') ?? null, alpha.id)
    assert.equal(denied.failure, 'auth')
    assert.equal(await pidOf(BETA), betaPid)
    await page.evaluate(() => { location.hash = '#/settings/machines' })
    const alphaRow = page.locator(`[data-testid=runtime-row][data-runtime-id="${alpha.id}"]`)
    await alphaRow.getByTestId('runtime-label').click()
    const details = page.getByTestId('runtime-details')
    const explanation = (await details.getByTestId('runtime-connection-failure').innerText({ timeout: 15_000 })).trim()
    assert.equal(await details.getByTestId('runtime-problem').getAttribute('data-step'), 'sign-in')
    await shot('auth-failure')
    await page.locator('[data-testid=runtime-row][data-state=connected] [data-testid=runtime-label]').last().click()
    assert.equal(await details.getByTestId('runtime-connection-failure').count(), 0, 'the failure is shown on another machine too')
    await alphaRow.getByTestId('runtime-label').click()
    fs.rmSync(path.join(data, `deny-${ALPHA}`))
    await details.getByTestId('runtime-retry').click()
    await connected(page, ALPHA)
    await details.getByTestId('runtime-connection-failure').waitFor({ state: 'detached', timeout: 10_000 })
    pass('auth-failure-retry', `"${explanation}" on ${ALPHA} only, ${BETA} stayed connected; Retry now connected it again`)

    // Saved connections come back by themselves after a restart.
    await app.close()
    ;({ app, page } = await launch())
    await Promise.all([connected(page, null), connected(page, ALPHA), connected(page, BETA)])
    await page.evaluate(() => { location.hash = '#/sessions' })
    await page.locator('[data-testid=session-row]').first().waitFor({ timeout: 15_000 })
    await showAllSessions(page)
    for (const m of machines) await page.locator(`[data-testid=session-row][data-session-id="${m.id}~${raw}"]`).waitFor({ timeout: 15_000 })
    pass('restart', 'both servers reconnected and all three sessions with the same id are listed')

    await page.evaluate(() => { location.hash = '#/settings/machines' })
    await page.evaluate((ref) => window.agentkeeper.projects.remove(ref), alphaRef)
    const savedAlpha = page.locator(`[data-testid=runtime-row][data-runtime-id="${alpha.id}"]`)
    await savedAlpha.getByTestId('runtime-label').click()
    await page.getByTestId('runtime-tab-connection').click()
    page.once('dialog', (dialog) => void dialog.accept())
    await page.getByTestId('runtime-remove').click()
    await savedAlpha.waitFor({ state: 'detached', timeout: 15_000 })
    await connected(page, BETA, 5_000)
    await page.evaluate(() => { location.hash = '#/sessions' })
    await page.locator('[data-testid=session-row]').first().waitFor({ timeout: 15_000 })
    await showAllSessions(page)
    await page.locator(`[data-testid=session-row][data-session-id="${beta.id}~${raw}"]`).waitFor({ timeout: 15_000 })
    assert.equal(await page.locator(`[data-testid=session-row][data-session-id^="${alpha.id}~"]`).count(), 0, 'sessions of the removed server are still listed')
    pass('remove-one', `${ALPHA} and its sessions are gone; ${BETA} stayed connected`)
    console.log(`\n${count} checks passed`)
  } catch (error) {
    await shot('failure')
    console.error('session rows:', await page.locator('[data-testid=session-row]').evaluateAll((rows) => rows.map((row) => `${row.dataset.sessionId} ${row.innerText.replace(/\s+/g, ' ')}`)).catch(() => []))
    throw error
  } finally {
    await page.evaluate(async (project) => {
      for (const r of await window.agentkeeper.runtime.list()) if (r.kind === 'ssh') await window.agentkeeper.projects.remove(`${r.id}~${project}`).catch(() => {})
    }, serverProject).catch(() => {})
    await app.close().catch(() => {})
    onServer(`rm -rf ~/${serverRoot} ~/.agentkeeper-stub/sessions/*${serverRoot}*`)
    const transcripts = path.join(os.homedir(), '.agentkeeper-stub/sessions')
    for (const name of fs.existsSync(transcripts) ? fs.readdirSync(transcripts) : []) {
      if (name.includes(path.basename(data))) fs.rmSync(path.join(transcripts, name), { recursive: true, force: true })
    }
    fs.rmSync(data, { recursive: true, force: true })
  }
}

main().catch((error) => { console.error('FAIL', error); process.exit(1) })
