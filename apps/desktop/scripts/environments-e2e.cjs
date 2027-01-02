require('./background.cjs')
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
// Drives the real desktop through the reference Docker recipe: create,
// connect beside the local runtime, stub session, suspend, resume, idle
// suspend, a failed suspend, destroy, plus a crash mid-create, a
// wrong host key, and a lost state file. Run from apps/desktop with
// Docker up, after `pnpm build` and `node scripts/runtime/package-server.mjs`
// in the repo root. Keep the computer awake: sleep makes the timeouts fire.
// Everything it makes is removed again. --shots=<dir> keeps screenshots.
const shots = process.argv.find((a) => a.startsWith('--shots='))?.slice(8)
const repo = path.resolve(__dirname, '../../..')
const recipe = path.join(repo, 'docs/runtime/environment-recipes/docker')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-env-e2e-'))
const userData = path.join(temp, 'user data')
const project = path.join(temp, 'project')
const image = `agentkeeper-environment-e2e-${process.pid}`
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const userKnownHosts = path.join(os.homedir(), '.ssh/known_hosts')
const knownHostsBefore = fs.existsSync(userKnownHosts) ? fs.readFileSync(userKnownHosts, 'utf8') : null

const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
})
async function waitFor(page, fn, arg, timeout = 30_000) {
  const deadline = Date.now() + timeout
  let last
  while (Date.now() < deadline) {
    last = await page.evaluate(fn, arg).catch((error) => ({ __failed: String(error) }))
    if (last && !last.__failed) return last
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`timed out waiting; last value ${JSON.stringify(last)}`)
}
async function ready(app) {
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => !!window.agentkeeper, null, { timeout: 30_000 })
  return page
}
const connected = (page, id, timeout = 60_000) => waitFor(page, async (wanted) =>
  (await window.agentkeeper.runtime.list()).find((r) => r.id === wanted && r.state === 'connected' && r.runtime) ?? null, id, timeout)

async function main() {
  fs.mkdirSync(path.join(project, '.agentkeeper/environments'), { recursive: true })
  fs.cpSync(recipe, path.join(project, '.agentkeeper/environments/docker'), { recursive: true })
  const config = JSON.parse(fs.readFileSync(path.join(recipe, 'project.json'), 'utf8'))
  config.environments.docker.env = { DOCKER_ENV_IMAGE: image }
  fs.writeFileSync(path.join(project, '.agentkeeper/project.json'), JSON.stringify(config))
  execFileSync('git', ['init', '-q', project])

  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ELECTRON_') && !k.startsWith('npm_')))
  const electron = require('electron')
  // An ssh in front of the real one, to count how often the environment is dialed.
  const bin = path.join(temp, 'bin')
  const dialLog = path.join(temp, 'dials')
  const realSsh = execFileSync('/bin/sh', ['-c', 'command -v ssh'], { encoding: 'utf8' }).trim()
  fs.mkdirSync(bin)
  fs.writeFileSync(dialLog, '')
  fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/sh\necho dial >> '${dialLog}'\nexec '${realSsh}' "$@"\n`, { mode: 0o755 })
  const sshDials = () => fs.readFileSync(dialLog, 'utf8').length
  const ids = new Set()
  const app = await _electron.launch({
    executablePath: electron,
    // A window covered by others stops rendering, and clicks wait for a frame.
    args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', path.resolve(__dirname, '..')],
    env: { ...env, PATH: `${bin}:${env.PATH}`, AGENTKEEPER_USER_DATA_DIR: userData, AGENTKEEPER_ENVIRONMENT_MINUTE_MS: '2000', AGENTKEEPER_DEBUG_PORT: String(await freePort()) },
    timeout: 60_000,
  })
  let passed = 0
  const pass = (name, detail) => { passed++; console.log(`PASS ${name} — ${detail}`) }
  const shot = async (page, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }) } }
  const settled = (page, id, timeout = 300_000) => waitFor(page, async (wanted) => {
    const found = (await window.agentkeeper.environments.list('local')).find((e) => e.id === `local~${wanted}`)
    return found && !found.operation ? found : null
  }, id, timeout)
  const row = (page, id) => page.getByTestId(`environment-${id}`)
  const openSettings = async (page) => {
    // Right after a load, the router's own first navigation can still replace this one.
    await waitFor(page, () => {
      if (!location.hash.startsWith('#/settings/machines/environments')) location.hash = '#/settings/machines/environments'
      return !!document.querySelector('[data-testid="environment-create-docker"]')
    })
  }
  try {
    const page = await ready(app)
    const localPid = (await connected(page, 'local')).runtime.pid
    const projectRef = `local~${project}`
    await page.evaluate((p) => window.agentkeeper.projects.add(p), projectRef)
    await page.reload()
    await ready(app)
    await connected(page, 'local')

    const refused = await page.evaluate((projectPath) => window.agentkeeper.environments.create({ projectPath, recipeId: 'docker' }).then(() => 'created', (e) => e.message), projectRef)
    assert.match(refused, /never approved/)
    await openSettings(page)
    await page.getByTestId('environment-review').click()
    await page.getByRole('dialog').getByText('docker.sh destroy').waitFor()
    await shot(page, 'trust')
    await page.getByRole('dialog').getByRole('button', { name: 'Trust', exact: true }).click()
    pass('trust', 'create refused until the commands were reviewed; the dialog lists them')

    await page.getByTestId('environment-create-docker').click()
    const first = await waitFor(page, async () => (await window.agentkeeper.environments.list('local'))[0] ?? null)
    assert.equal(first.projectPath, projectRef)
    const id = first.id.replace(/^local~/, '')
    const ref = first.id
    ids.add(id)
    const created = await settled(page, id)
    assert.equal(created.state, 'ready', created.error ?? created.outputTail)
    const hostKey = docker('exec', id, 'cut', '-d ', '-f1,2', '/etc/ssh/ssh_host_ed25519_key.pub')
    assert.equal(created.destination.hostKey, hostKey)
    const pinned = path.join(userData, 'environments', id, 'known_hosts')
    assert.equal(fs.readFileSync(pinned, 'utf8'), `agentkeeper-${id} ${hostKey}\n`)
    assert.match(docker('exec', id, 'sh', '-c', 'ls /home/dev/.agentkeeper/runtime'), /^\d/)
    pass('create', `${id} on port ${created.destination.port}, agentkeeperd ${created.runtimeVersion} installed from the package`)

    // The stub harness replaces a real login; the recipe itself knows nothing about it.
    docker('exec', id, 'sh', '-c', 'printf "AGENTKEEPER_STUB_HARNESS=1\\nAGENTKEEPER_STUB_DELAY_MS=20\\n" >> /etc/environment; su - dev -c "git init -q ~/work && git -C ~/work config user.name dev && git -C ~/work config user.email dev@example.invalid && git -C ~/work commit -q --allow-empty -m start"')
    const connection = () => page.evaluate(async (wanted) => (await window.agentkeeper.runtime.list()).find((r) => r.connection?.environment?.id === wanted) ?? null, id)
    const connect = async () => {
      await row(page, id).getByTestId('environment-connect').click()
      await row(page, id).getByTestId('environment-connected').waitFor({ timeout: 60_000 })
      return connection()
    }
    const off = async () => {
      await page.evaluate((r) => window.agentkeeper.runtime.setEnabled(r, false), rid)
      assert.equal((await connection()).state, 'disabled')
    }
    const remote = await connect()
    const rid = remote.id
    const work = `${rid}~/home/dev/work`
    assert.deepEqual(remote.connection.environment, { id, identity: 'agentkeeper', managedBy: 'local' })
    assert.equal(remote.runtime.owner, 'dev')
    assert.equal((await connected(page, 'local')).runtime.pid, localPid)
    assert.deepEqual(await page.evaluate(async () => (await window.agentkeeper.runtime.list()).map((r) => r.state)), ['connected', 'connected'])
    await shot(page, 'connected')
    pass('connect-beside-local', `${remote.label} is ${rid}; the local runtime kept running as pid ${localPid}`)

    const session = await page.evaluate(async (projectPath) => {
      window.__events = []
      window.agentkeeper.sessions.onEvent((e) => window.__events.push(e))
      await window.agentkeeper.projects.add(projectPath)
      return window.agentkeeper.sessions.start({ projectPath, initialPrompt: 'please run approval', harnessId: 'stub', model: 'stub', permissionMode: 'ask' })
    }, work)
    const pending = await waitFor(page, async ({ r, sessionLocalId }) => (await window.agentkeeper.approvals.list(r, { sessionLocalId })).find((a) => a.status === 'pending') ?? null, { r: rid, sessionLocalId: session })
    await page.evaluate((approval) => window.agentkeeper.approvals.decide({ id: approval, optionId: 'allow' }), pending.id)
    await waitFor(page, (s) => window.__events.some((e) => e.sessionId === s && JSON.stringify(e).includes('whoami: dev')), session)
    pass('session', 'a stub session ran whoami as dev after an approval')

    await row(page, id).getByTestId('environment-suspend').click()
    await page.locator(`[data-testid="environment-${id}"][data-state="suspended"]`).waitFor({ timeout: 60_000 })
    assert.equal(docker('inspect', '-f', '{{.State.Status}}', id), 'exited')
    assert.deepEqual([(await connection()).state, (await connection()).connection.enabled], ['disabled', false])
    assert.equal((await connection()).connection.paused, 'suspended')
    // Longer than the first retries would wait: nothing may dial the stopped machine.
    const dials = sshDials()
    assert(dials > 0, 'the counting ssh was not used')
    await new Promise((r) => setTimeout(r, 5_000))
    assert.equal(sshDials(), dials)
    assert.equal((await connection()).state, 'disabled')
    const suspendedPreview = await page.evaluate((e) => window.agentkeeper.environments.previewDestroy(e), ref)
    assert.equal(suspendedPreview.notInspected, 'suspended')
    await row(page, id).getByTestId('environment-resume').click()
    await page.locator(`[data-testid="environment-${id}"][data-state="ready"]`).waitFor({ timeout: 90_000 })
    const resumed = await settled(page, id)
    assert.equal(String(resumed.destination.port), docker('port', id, '22/tcp').split(':').pop())
    const again = await connect()
    assert.equal(again.id, rid)
    assert.equal(again.connection.target, `ssh://dev@127.0.0.1:${resumed.destination.port}`)
    const kept = await page.evaluate((s) => window.agentkeeper.sessions.getByLocalId(s), session)
    assert(kept, 'the session is gone after suspend and resume')
    await off()
    pass('suspend-resume', `suspending turned the connection off without a retry; port ${created.destination.port} → ${resumed.destination.port}; the same connection came back with its session`)

    // Someone else answering on that address: a new host key must be refused.
    docker('exec', id, 'sh', '-c', 'cp -p /etc/ssh/ssh_host_ed25519_key /root/k; cp -p /etc/ssh/ssh_host_ed25519_key.pub /root/k.pub; rm /etc/ssh/ssh_host_*; ssh-keygen -q -t ed25519 -N "" -f /etc/ssh/ssh_host_ed25519_key; kill -HUP 1')
    await new Promise((r) => setTimeout(r, 1_000))
    const tampered = await page.evaluate((e) => window.agentkeeper.environments.check(e).then(() => 'accepted', (x) => x.message), ref)
    assert.match(tampered, /different host key/)
    const unreachable = await page.evaluate((e) => window.agentkeeper.environments.previewDestroy(e), ref)
    assert.equal(unreachable.notInspected, 'unreachable')
    docker('exec', id, 'sh', '-c', 'mv /root/k /etc/ssh/ssh_host_ed25519_key; mv /root/k.pub /etc/ssh/ssh_host_ed25519_key.pub; kill -HUP 1')
    await new Promise((r) => setTimeout(r, 1_000))
    assert.equal((await page.evaluate((e) => window.agentkeeper.environments.check(e), ref)).state, 'ready')
    pass('host-key-pin', 'a different host key was refused by the recipe check and by ssh; the original one works again')

    // Crash the local runtime while a second create is running.
    fs.writeFileSync(path.join(project, '.agentkeeper/environments/docker/docker.sh'), fs.readFileSync(path.join(recipe, 'docker.sh'), 'utf8').replace('    wait_for_key\n    docker exec --interactive', '    wait_for_key\n    [ ! -e "$AGENTKEEPER_PROJECT_PATH/slow" ] || { touch "$AGENTKEEPER_PROJECT_PATH/sleeping"; sleep 60; }\n    docker exec --interactive'))
    fs.writeFileSync(path.join(project, 'slow'), '')
    const second = (await page.evaluate((projectPath) => window.agentkeeper.environments.create({ projectPath, recipeId: 'docker' }), projectRef)).id.replace(/^local~/, '')
    ids.add(second)
    const deadline = Date.now() + 60_000
    while (!fs.existsSync(path.join(project, 'sleeping'))) { assert(Date.now() < deadline, 'the second create never got to its pause'); await new Promise((r) => setTimeout(r, 200)) }
    const lock = JSON.parse(fs.readFileSync(path.join(userData, 'runtime/agentkeeperd.lock'), 'utf8'))
    process.kill(lock.pid, 'SIGKILL')
    const interrupted = await waitFor(page, async ({ wanted }) => {
      const found = (await window.agentkeeper.environments.list('local')).find((e) => e.id === `local~${wanted}`)
      return found && !found.operation && found.state === 'failed' && found.lastCheck ? found : null
    }, { wanted: second }, 60_000)
    assert.equal(interrupted.lastCheck.state, 'running')
    pass('crash-mid-create', `runtime ${lock.pid} killed; after the restart: "${interrupted.error}"`)

    const destroyById = (e) => page.evaluate(async (wanted) => {
      const preview = await window.agentkeeper.environments.previewDestroy(wanted)
      return window.agentkeeper.environments.destroy(wanted, preview.confirmation)
    }, `local~${e}`)
    // Lose the records: only the provider still knows about the second one.
    const stateFile = path.join(userData, 'environments/state.json')
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    fs.writeFileSync(stateFile, JSON.stringify({ ...state, environments: state.environments.filter((e) => e.id !== second) }))
    const orphans = await page.evaluate((p) => window.agentkeeper.environments.findOrphans(p, 'docker'), projectRef)
    assert.deepEqual(orphans.map((e) => [e.id, e.orphan]), [[`local~${second}`, true]])
    assert.equal((await destroyById(second)).environment.state, 'destroyed')
    assert.equal(docker('ps', '-aq', '--filter', `name=${second}`), '')
    pass('orphan', `${second} found through the recipe's list command and destroyed`)

    const cli = (...args) => execFileSync(electron, [path.resolve(__dirname, '../out/main/agentkeeperd-cli.js'), 'env', ...args], { encoding: 'utf8', env: { ...env, ELECTRON_RUN_AS_NODE: '1', AGENTKEEPER_DATA_DIR: userData } })
    assert.match(cli('list'), new RegExp(`${id}.*ready`))
    assert.equal(JSON.parse(cli('connect', id, '--json')).id, id)
    // Without --yes nothing is destroyed, and the exit code says so.
    assert.throws(() => cli('destroy', id), (error) => error.status === 2 && /Nothing was destroyed/.test(error.stdout))
    pass('cli', 'env list, connect, and destroy without --yes work against the running runtime')

    // Idle suspend relies on this probe, so probing must not count as activity.
    const remoteStatus = () => JSON.parse(docker('exec', '--user', 'dev', id, 'sh', '-c', '~/.agentkeeper/runtime/*/bin/agentkeeperd status --json').split('\n').pop())
    const probe = () => page.evaluate((e) => window.agentkeeper.environments.previewDestroy(e), ref)
    assert.equal((await probe()).activeSessions, 0)
    const before = remoteStatus()
    await probe()
    const after = remoteStatus()
    assert(before.running && after.running)
    assert.equal(after.seq, before.seq)
    // A session waiting for an answer keeps counting after this desktop left.
    await openSettings(page)
    await connect()
    await page.evaluate((projectPath) => window.agentkeeper.sessions.start({ projectPath, initialPrompt: 'please run approval', harnessId: 'stub', model: 'stub', permissionMode: 'ask' }), work)
    const waiting = await waitFor(page, async (r) => (await window.agentkeeper.approvals.list(r, {})).find((a) => a.status === 'pending') ?? null, rid)
    await off()
    assert.equal((await probe()).activeSessions, 1)
    await connect()
    await page.evaluate((approval) => window.agentkeeper.approvals.decide({ id: approval, optionId: 'allow' }), waiting.id)
    await waitFor(page, async (p) => (await window.agentkeeper.sessions.listPersisted(p)).every((s) => !['starting', 'running', 'blocked'].includes(s.status)), work)
    await off()
    assert.equal((await probe()).activeSessions, 0)
    pass('activity-probe', `counted 0, then 1 waiting session, then 0 after it was answered; probing left the event seq at ${after.seq}`)

    // Five idle minutes are ten seconds here. The window stays open, connected, and polling throughout.
    const setIdle = async (minutes) => {
      if (minutes) config.environments.docker.idleSuspendMinutes = minutes
      else delete config.environments.docker.idleSuspendMinutes
      fs.writeFileSync(path.join(project, '.agentkeeper/project.json'), JSON.stringify(config))
      await page.evaluate(async (p) => { const state = await window.agentkeeper.projectActions.get(p); await window.agentkeeper.projectActions.trust(p, state.hash) }, projectRef)
    }
    await connect()
    const unanswered = await page.evaluate((projectPath) => window.agentkeeper.sessions.start({ projectPath, initialPrompt: 'please run approval', harnessId: 'stub', model: 'stub', permissionMode: 'ask' }), work)
    const held = await waitFor(page, async (r) => (await window.agentkeeper.approvals.list(r, {})).find((a) => a.status === 'pending') ?? null, rid)
    await setIdle(5)
    await new Promise((r) => setTimeout(r, 15_000))
    assert.deepEqual([(await settled(page, id)).state, (await connection()).state], ['ready', 'connected'])
    await page.evaluate((approval) => window.agentkeeper.approvals.decide({ id: approval, optionId: 'allow' }), held.id)
    await page.evaluate((s) => { location.hash = `#/sessions/${s}` }, encodeURIComponent(unanswered))
    const answeredAt = Date.now()
    await waitFor(page, async ({ r, wanted }) => {
      await Promise.allSettled([window.agentkeeper.sessions.listPersisted(r), window.agentkeeper.approvals.list(r, {}), window.agentkeeper.projects.list(r)])
      return (await window.agentkeeper.environments.list('local')).some((e) => e.id === wanted && e.state === 'suspended' && !e.operation)
    }, { r: rid, wanted: ref }, 60_000)
    const idleFor = Date.now() - answeredAt
    assert(idleFor >= 9_000, `suspended after ${idleFor} ms`)
    assert.equal(docker('inspect', '-f', '{{.State.Status}}', id), 'exited')
    const asleep = await connection()
    assert.deepEqual([asleep.state, asleep.connection.paused], ['disabled', 'suspended'])
    await page.getByTestId('session-suspended').waitFor()
    await shot(page, 'idle-suspended')
    const quiet = sshDials()
    await new Promise((r) => setTimeout(r, 5_000))
    assert.equal(sshDials(), quiet)
    assert.equal(docker('inspect', '-f', '{{.State.Status}}', id), 'exited')
    await setIdle(null)
    await page.getByTestId('session-resume-environment').click()
    await connected(page, rid, 90_000)
    await page.getByTestId('session-suspended').waitFor({ state: 'detached' })
    pass('idle-suspend', `kept running for a waiting approval; suspended ${Math.round(idleFor / 1000)} s after it was answered with this window connected and polling; stayed off until Resume in the session`)

    const recipeScript = path.join(project, '.agentkeeper/environments/docker/docker.sh')
    const working = fs.readFileSync(recipeScript, 'utf8')
    fs.writeFileSync(recipeScript, working.replace('case "${1:-}" in', 'case "${1:-}" in\n  suspend | destroy) echo "refused by the test" >&2; exit 1 ;;'))
    assert.match(await page.evaluate((e) => window.agentkeeper.environments.suspend(e).then(() => 'suspended', (x) => x.message), ref), /suspend command failed/)
    await connected(page, rid)
    assert.equal((await destroyById(id)).environment.state, 'failed')
    await connected(page, rid)
    fs.writeFileSync(recipeScript, working)
    assert.equal((await page.evaluate((e) => window.agentkeeper.environments.check(e), ref)).state, 'ready')
    await off()
    pass('failed-suspend', 'after a suspend and a destroy that failed, the connection came back by itself')

    docker('exec', '--user', 'dev', id, 'sh', '-c', 'echo x > ~/work/unsaved.txt')
    await openSettings(page)
    await connect()
    await row(page, id).getByTestId('environment-destroy').click()
    const findings = page.getByTestId('environment-destroy-findings')
    await findings.waitFor({ timeout: 60_000 })
    const text = (await findings.innerText()).replace(/\s+/g, ' ')
    assert.match(text, /\/home\/dev\/work/)
    assert.match(text, /1 uncommitted file/)
    assert.match(text, /1 unpushed commit/)
    await shot(page, 'destroy')
    docker('exec', '--user', 'dev', id, 'sh', '-c', 'echo x > ~/work/later.txt')
    await page.getByTestId('environment-destroy-confirm').click()
    await page.getByText('The environment changed since you opened this dialog').waitFor({ timeout: 30_000 })
    assert.equal(docker('inspect', '-f', '{{.State.Status}}', id), 'running')
    await page.getByTestId('environment-destroy-confirm').click()
    await page.locator(`[data-testid="environment-${id}"][data-state="destroyed"]`).waitFor({ timeout: 60_000 })
    assert.equal(docker('ps', '-aq', '--filter', `name=${id}`), '')
    await waitFor(page, async () => (await window.agentkeeper.runtime.list()).length === 1)
    const savedConnections = JSON.parse(fs.readFileSync(path.join(userData, 'client-settings.json'), 'utf8')).runtimeConnections
    assert.deepEqual(savedConnections, [])
    assert.equal((await destroyById(id)).environment.state, 'destroyed')
    await shot(page, 'destroyed')
    await row(page, id).getByTestId('environment-forget').click()
    await row(page, id).waitFor({ state: 'detached' })
    pass('destroy', `warned "${text}"; asked again after a new file; container and saved connection gone; a second destroy is harmless`)

    const knownHostsAfter = fs.existsSync(userKnownHosts) ? fs.readFileSync(userKnownHosts, 'utf8') : null
    assert.equal(knownHostsAfter, knownHostsBefore)
    pass('user-known-hosts', 'the user\'s ~/.ssh/known_hosts did not change')
    console.log(`\n${passed} checks passed`)
  } catch (error) {
    const page = await app.firstWindow().catch(() => null)
    if (page) { await shot(page, 'failure'); console.error(JSON.stringify(await page.evaluate(() => window.agentkeeper.environments.list('local')).catch(() => null), null, 1)) }
    throw error
  } finally {
    await app.close().catch(() => {})
    for (const id of ids) { try { docker('rm', '-f', '-v', id) } catch { /* already gone */ } }
    try { docker('rmi', '-f', image) } catch { /* never built */ }
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

main().catch((error) => { console.error('FAIL', error); process.exit(1) })
