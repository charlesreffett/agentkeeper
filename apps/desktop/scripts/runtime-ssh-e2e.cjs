const { execFileSync, spawnSync } = require('node:child_process')
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
// Run after pnpm build from apps/desktop, with the runtime lab up
// (scripts/runtime-lab/lab.sh start). Connects the desktop to lab-alice over
// SSH, runs a stub session through an approval, then switches back to Local.
// --target=<host> picks another lab host; --shots=<dir> keeps screenshots.
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const target = arg('target') ?? 'lab-alice'
const user = target.replace(/^lab-(sd-)?/, '')
const shots = arg('shots')
const lab = process.env.AGENTKEEPER_LAB_NAME
const sshConfig = path.resolve(__dirname, '../../../scripts/runtime-lab', lab && lab !== 'agentkeeper-lab' ? `.state-${lab}` : '.state', 'ssh_config')
assert(fs.existsSync(sshConfig), `no lab ssh_config at ${sshConfig}; run lab.sh start first`)

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-ssh-e2e-'))
// The desktop runs plain `ssh`; this wrapper points it at the lab's config.
const bin = path.join(profile, 'bin')
fs.mkdirSync(bin)
fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/sh\nif [ -f '${bin}/deny' ]; then echo 'lab: Permission denied (publickey).' >&2; exit 255; fi\nexec /usr/bin/ssh -F '${sshConfig}' "$@"\n`, { mode: 0o755 })

const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
})

async function waitFor(page, fn, arg, timeout = 30_000) {
  const deadline = Date.now() + timeout
  let last
  while (Date.now() < deadline) {
    let threw = false
    last = await page.evaluate(fn, arg).catch((error) => { threw = true; return String(error) })
    if (last && !threw) return last
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`timed out waiting; last value ${JSON.stringify(last)}`)
}

async function freshPage(app) {
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => !!window.agentkeeper, null, { timeout: 30_000 })
  return page
}

async function main() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ELECTRON_') && !k.startsWith('npm_')))
  const executablePath = path.resolve(__dirname, '../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
  const launchEnv = async () => ({ ...env, PATH: `${bin}:${env.PATH}`, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: String(await freePort()) })
  const app = await _electron.launch({ executablePath, args: [path.resolve(__dirname, '..')], env: await launchEnv(), timeout: 60_000 })
  const results = []
  const pass = (name, detail) => { results.push(name); console.log(`PASS ${name} — ${detail}`) }
  try {
    let page = await freshPage(app)
    const local = await waitFor(page, async () => {
      const info = await window.agentkeeper.runtime.info()
      return info.state === 'connected' ? info : null
    })
    assert.equal(local.connection.kind, 'local')
    pass('local-runtime', `${local.label} (${local.state})`)

    const second = spawnSync(executablePath, [path.resolve(__dirname, '..')], { env: await launchEnv(), encoding: 'utf8', timeout: 30_000 })
    const owner = /Another AgentKeeper.*/.exec(`${second.stdout}${second.stderr}`)?.[0] ?? ''
    assert(owner.includes(`pid ${app.process().pid}`), `second instance said: ${second.stdout}${second.stderr}`)
    pass('second-instance-names-owner', owner)

    void page.evaluate((t) => { window.agentkeeper.runtime.setConnection({ kind: 'ssh', target: t }).catch(() => {}) }, target).catch(() => {})
    await page.waitForEvent('load', { timeout: 60_000 }).catch(() => {})
    page = await freshPage(app)
    const remote = await waitFor(page, async () => {
      const info = await window.agentkeeper.runtime.info()
      return info.state === 'connected' ? info : null
    }, null, 60_000)
    assert.equal(remote.connection.kind, 'ssh')
    assert.match(remote.label, new RegExp(`^${user}@`), `label ${remote.label}`)
    await page.getByTestId('runtime-pill').waitFor({ timeout: 15_000 })
    pass('connect-over-ssh', `${remote.label} — pill shows "${(await page.getByTestId('runtime-pill').innerText()).trim()}"`)
    if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'remote-shell.png') }) }

    const projectPath = `/home/${user}/src/demo`
    await page.evaluate((p) => window.agentkeeper.projects.remove(p).catch(() => {}), projectPath)
    const nativePicker = await page.evaluate(() => window.agentkeeper.projects.pickFolder().then(() => 'opened', (e) => e.message))
    assert.match(nativePicker, /remote runtime/, `native folder picker should refuse while remote: ${nativePicker}`)

    // Add the project the way a user would: from a draft session's project picker.
    await page.getByRole('button', { name: 'New session' }).first().click()
    await page.getByTestId('launch-project').click()
    await page.getByTestId('launch-new-project').click()
    const prompt = page.getByTestId('remote-folder-dialog')
    await prompt.waitFor({ timeout: 10_000 })
    assert((await prompt.innerText()).includes(remote.label), 'prompt does not name the runtime')
    await page.getByTestId('remote-folder-path').fill(`/home/${user}/does-not-exist`)
    await page.getByTestId('remote-folder-confirm').click()
    const missing = (await page.getByTestId('remote-folder-error').innerText({ timeout: 10_000 })).trim()
    assert.match(missing, /does not exist/, missing)
    await page.getByTestId('remote-folder-path').fill('~/src/demo')
    await page.getByTestId('remote-folder-confirm').click()
    await prompt.waitFor({ state: 'hidden', timeout: 15_000 })
    await waitFor(page, async (p) => (await window.agentkeeper.projects.list()).some((x) => x.path === p), projectPath)
    await page.getByTestId('launch-project').filter({ hasText: 'demo' }).waitFor({ timeout: 10_000 })
    if (shots) await page.screenshot({ path: path.join(shots, 'remote-project-added.png') })
    pass('remote-project-from-draft', `"${missing}" for a missing path; ~/src/demo added as ${projectPath} and chosen for the draft; native picker refused`)

    await page.getByTestId('launch-project').click()
    await page.getByTestId('launch-manage-projects').click()
    await page.getByTestId('project-open').click()
    await prompt.waitFor({ timeout: 10_000 })
    await prompt.getByRole('button', { name: 'Cancel' }).click()
    await prompt.waitFor({ state: 'hidden', timeout: 10_000 })
    pass('manage-projects-from-draft', 'Manage projects opens from the draft picker and its Open button asks for a server path')
    await page.mouse.click(5, 5)

    await page.evaluate(() => {
      window.__events = []
      window.__approvals = []
      window.agentkeeper.sessions.onEvent((e) => window.__events.push(e))
      window.agentkeeper.approvals.onChanged((e) => window.__approvals.push(e))
    })
    const sessionId = await page.evaluate((p) => window.agentkeeper.sessions.start({
      projectPath: p, initialPrompt: 'please run approval', harnessId: 'stub', model: 'stub', permissionMode: 'ask',
    }), projectPath)
    const pending = await waitFor(page, async (id) => {
      const list = await window.agentkeeper.approvals.list({ sessionLocalId: id })
      return list.find((a) => a.status === 'pending') ?? null
    }, sessionId)
    const streamed = await page.evaluate((id) => window.__events.filter((e) => e.sessionId === id).length, sessionId)
    assert(streamed > 0, 'no session events streamed before the approval')
    pass('session-streams', `${streamed} events for ${sessionId} before the approval`)

    await page.evaluate((id) => window.agentkeeper.approvals.decide({ id, optionId: 'allow' }), pending.id)
    await waitFor(page, ({ id, who }) => window.__events.some((e) => e.sessionId === id && JSON.stringify(e).includes(`whoami: ${who}`)), { id: sessionId, who: user })
    const notified = await page.evaluate((id) => window.__approvals.filter((e) => e.sessionLocalId === id).length, sessionId)
    pass('approval-round-trip', `${pending.request.command} allowed from the desktop; stub ran whoami as ${user}; ${notified} approvals.changed events`)

    const state = (wanted) => waitFor(page, async (w) => {
      const info = await window.agentkeeper.runtime.info()
      return info.state === w ? info : null
    }, wanted, 45_000)
    const remoteRun = (command) => { try { return execFileSync('/usr/bin/ssh', ['-F', sshConfig, target, command], { encoding: 'utf8' }) } catch { return '' } }
    assert(!remote.outdated, `lab runtime reported as outdated: ${JSON.stringify(remote.outdated)}`)
    const before = (await state('connected')).runtime.pid
    remoteRun(`kill -9 ${before}`)
    await waitFor(page, async (pid) => {
      const info = await window.agentkeeper.runtime.info()
      return info.state === 'connected' && info.runtime.pid !== pid
    }, before, 45_000)
    const listed = await waitFor(page, async (id) => window.agentkeeper.sessions.getByLocalId(id), sessionId)
    assert(listed, 'session missing after the runtime was killed')
    await app.evaluate(({ powerMonitor }) => { powerMonitor.emit('resume') })
    await state('connected')
    pass('reconnects-after-runtime-kill', `pid ${before} → ${(await state('connected')).runtime.pid}; session kept; resume event harmless`)

    fs.writeFileSync(path.join(bin, 'deny'), '')
    remoteRun('agentkeeperd stop')
    const denied = await state('failed')
    assert.equal(denied.failure, 'auth')
    await page.getByTestId('runtime-pill').click()
    await page.getByTestId('runtime-connection-failure').waitFor({ timeout: 15_000 })
    const explanation = (await page.getByTestId('runtime-connection-failure').innerText()).trim()
    if (shots) await page.screenshot({ path: path.join(shots, 'auth-failure.png') })
    fs.rmSync(path.join(bin, 'deny'))
    await page.getByTestId('runtime-retry').click()
    await state('connected')
    pass('auth-failure-retry', `"${explanation}"; Retry now connected again`)

    void page.evaluate(() => { window.agentkeeper.runtime.setConnection({ kind: 'local' }).catch(() => {}) }).catch(() => {})
    await page.waitForEvent('load', { timeout: 60_000 }).catch(() => {})
    page = await freshPage(app)
    const back = await waitFor(page, async () => {
      const info = await window.agentkeeper.runtime.info()
      return info.state === 'connected' && info.connection.kind === 'local' ? info : null
    }, null, 60_000)
    assert.equal(await page.getByTestId('runtime-pill').count(), 0, 'runtime pill still shown on Local')
    const localProjects = await page.evaluate(() => window.agentkeeper.projects.list())
    assert(!JSON.stringify(localProjects).includes(projectPath), 'remote project leaked into the local runtime')
    pass('switch-back-to-local', `${back.label} (${back.state}); remote project not in local registry`)
    console.log(`\n${results.length} checks passed`)
  } finally {
    await app.close().catch(() => {})
    fs.rmSync(profile, { recursive: true, force: true })
  }
}

main().catch((error) => { console.error('FAIL', error); process.exit(1) })
