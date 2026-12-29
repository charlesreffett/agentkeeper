require('./background.cjs')
const { _electron } = require('playwright-core')
const AdmZip = require('adm-zip')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
// Run after pnpm build from apps/desktop, with the runtime lab up
// (scripts/runtime-lab/lab.sh start). Installs one fixture plugin per backend
// placement and checks where each runs, first on this computer, then on this
// computer and the lab at once. --target=<host> picks another lab host;
// --shots=<dir> keeps screenshots.
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const target = arg('target') ?? 'lab-alice'
const user = target.replace(/^lab-(sd-)?/, '')
const shots = arg('shots')
const lab = process.env.AGENTKEEPER_LAB_NAME
const sshConfig = path.resolve(__dirname, '../../../scripts/runtime-lab', lab && lab !== 'agentkeeper-lab' ? `.state-${lab}` : '.state', 'ssh_config')
assert(fs.existsSync(sshConfig), `no lab ssh_config at ${sshConfig}; run lab.sh start first`)
const ssh = (command) => execFileSync('ssh', ['-F', sshConfig, target, command], { encoding: 'utf8' }).trim()

// Short names: macOS limits socket paths inside the profile to 104 bytes.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-plugin-'))
const profile = path.join(temp, 'data')
const bin = path.join(temp, 'bin')
fs.mkdirSync(profile)
fs.mkdirSync(bin)
// The desktop runs plain `ssh`; this wrapper points it at the lab's config.
fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/sh\nexec /usr/bin/ssh -F '${sshConfig}' "$@"\n`, { mode: 0o755 })

const SOURCE = fs.readFileSync(path.join(__dirname, 'fixtures/placement-plugin/index.js'), 'utf8')
const SETTINGS = {
  type: 'object',
  required: ['url', 'token'],
  properties: {
    url: { type: 'string', kind: 'plain', title: 'Site URL' },
    program: { type: 'string', kind: 'machine', title: 'Program path' },
    note: { type: 'string', title: 'Unclassified note' },
    token: { type: 'string', kind: 'secret', title: 'Access token' },
  },
}
function pack(id, version, placement, settings) {
  const zip = new AdmZip()
  zip.addFile('manifest.json', Buffer.from(JSON.stringify({
    schema_version: 1, id, name: id, version, entry: 'index.js', ...(placement ? { backend_placement: placement } : {}),
    permissions: ['commands', 'nativeProcess', 'network', 'projects', 'secrets', 'ui', 'workItems'],
    network: { hosts: ['https://api.github.com'] },
    ...(settings ? { settings_schema: settings } : {}),
    renderer: { entry: 'renderer.js', views: ['main'] },
    contributes: { routes: [{ id: 'main', path: 'main', view: 'main' }], navigation: [{ id: 'main', label: id, route: 'main' }] },
  })))
  zip.addFile('index.js', Buffer.from(SOURCE.replaceAll('%ID%', id)))
  zip.addFile('renderer.js', Buffer.from(`/* ${id} ${version} */
agentkeeperPlugin.invoke('${id}.report', {}).then((seen) => { document.getElementById('app').textContent = 'answered by ' + seen.user + ' in the ' + seen.placement })`))
  const file = path.join(temp, `${id}-${version}.akp`)
  zip.writeZip(file)
  return file
}

const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
})

async function waitFor(page, fn, value, timeout = 30_000) {
  const deadline = Date.now() + timeout
  let last
  while (Date.now() < deadline) {
    last = await page.evaluate(fn, value).catch((error) => ({ error: String(error) }))
    if (last && !last.error) return last
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`timed out waiting; last value ${JSON.stringify(last)}`)
}

async function freshPage(app) {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    // Desktop plugins run in hidden windows, so the first window is not always the app.
    for (const page of app.windows()) {
      // Evaluating in a page that is about to navigate can hang, hence the race.
      const ready = await Promise.race([
        page.evaluate(() => !!window.agentkeeper).catch(() => false),
        new Promise((resolve) => setTimeout(resolve, 2_000, false)),
      ])
      if (ready) return page
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('the app window did not appear')
}

const LOCAL = 'local'
const install = (page, machine, filePath) => page.evaluate(async ([runtimeId, file]) => {
  const { token } = await window.agentkeeper.plugins.prepareAkpInstall(runtimeId, { filePath: file })
  await window.agentkeeper.plugins.confirmAkpInstall(token)
}, [machine, filePath])
const installOnRuntime = (page, machine, id) => page.evaluate(async ([runtimeId, plugin]) => {
  const { token } = await window.agentkeeper.plugins.prepareRuntimeInstall(runtimeId, plugin)
  await window.agentkeeper.plugins.confirmAkpInstall(token)
}, [machine, id])
const report = (page, machine, id) => page.evaluate(([runtimeId, plugin]) => window.agentkeeper.plugins.invoke(runtimeId, plugin, `${plugin}.report`, {}), [machine, id])
const failure = (page, machine, id) => page.evaluate(([runtimeId, plugin]) => window.agentkeeper.plugins.invoke(runtimeId, plugin, `${plugin}.report`, {}).then(() => 'answered', (error) => error.message), [machine, id])
const remember = (page, machine, id, token) => page.evaluate(([runtimeId, plugin, value]) => window.agentkeeper.plugins.invoke(runtimeId, plugin, `${plugin}.remember`, { token: value }), [machine, id, token])
const record = (page, machine, id) => page.evaluate(async ([runtimeId, plugin]) => {
  const found = (await window.agentkeeper.plugins.list(runtimeId)).find((candidate) => candidate.id === plugin)
  return found ? { version: found.version, placement: found.placement, status: found.status, enabled: found.enabled, runtimeState: found.runtimeState, availableVersion: found.availableVersion } : null
}, [machine, id])

async function main() {
  ssh('agentkeeperd stop >/dev/null 2>&1; rm -rf ~/.agentkeeper/runtime-data ~/.local/share/agentkeeper; true')
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ELECTRON_') && !k.startsWith('npm_')))
  const app = await _electron.launch({
    executablePath: path.resolve(__dirname, '../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
    args: [path.resolve(__dirname, '..')],
    // The file backend keeps this run out of the OS keychain.
    env: { ...env, PATH: `${bin}:${env.PATH}`, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_SECRETS_BACKEND: 'file', AGENTKEEPER_DEBUG_PORT: String(await freePort()) },
    timeout: 60_000,
  })
  const log = []
  app.process().stdout.on('data', (chunk) => log.push(String(chunk)))
  app.process().stderr.on('data', (chunk) => log.push(String(chunk)))
  let checks = 0
  const pass = (name, detail) => { checks++; console.log(`PASS ${name} — ${detail}`) }
  const shot = async (page, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }) } }
  try {
    const page = await freshPage(app)
    await waitFor(page, async () => (await window.agentkeeper.runtime.list()).some((r) => r.kind === 'local' && r.state === 'connected'))
    // The native confirmation is the one step a script cannot click; keep what it said.
    await app.evaluate(({ dialog }) => {
      globalThis.__confirmations = []
      dialog.showMessageBox = async (...args) => { globalThis.__confirmations.push(args.at(-1).detail); return { response: 1, checkboxChecked: false } }
    })

    await install(page, LOCAL, pack('fixture-client', '1.0.0'))
    await install(page, LOCAL, pack('fixture-runtime', '1.0.0', 'runtime'))
    await install(page, LOCAL, pack('fixture-both', '1.0.0', 'both'))
    const me = os.userInfo().username
    const here = async () => {
      for (const [id, placement] of [['fixture-client', 'client'], ['fixture-runtime', 'runtime'], ['fixture-both', 'runtime']]) {
        const seen = await report(page, LOCAL, id)
        assert.deepEqual({ placement: seen.placement, user: seen.user, host: seen.host, projects: seen.projects, secret: seen.secret }, { placement, user: me, host: os.hostname(), projects: [], secret: `local ${id}` }, id)
        assert.match(seen.undeclaredNetwork, /^refused/)
        assert.equal(seen.nodeAccess, 'none')
      }
    }
    for (const id of ['fixture-client', 'fixture-runtime', 'fixture-both']) await remember(page, LOCAL, id, `local ${id}`)
    await here()
    pass('local-placements', `client in the desktop, runtime and both in the local runtime, all as ${me}`)
    const bundle = await page.evaluate((id) => window.agentkeeper.plugins.getRendererBundle(id, 'fixture-runtime', 'main'), LOCAL)
    assert.match(bundle.script, /fixture-runtime 1\.0\.0/)
    pass('renderer-bundle', 'the view of a runtime plugin loads in the desktop')

    const server = (await page.evaluate((host) => window.agentkeeper.runtime.add({ target: host }), target)).id
    const { label } = await waitFor(page, async (id) => (await window.agentkeeper.runtime.list()).find((r) => r.id === id && r.state === 'connected'), server, 60_000)
    const missing = await record(page, server, 'fixture-runtime')
    assert.deepEqual({ state: missing.runtimeState, enabled: missing.enabled }, { state: 'missing', enabled: false })
    assert.match(await failure(page, server, 'fixture-runtime'), new RegExp(`fixture-runtime is not installed on ${user}@`))
    assert.equal((await report(page, server, 'fixture-both')).placement, 'client')
    await here()
    pass('missing-on-server', `reported as not installed on ${label}; this computer's copies still run`)
    await page.evaluate(() => { location.hash = '#/settings/plugins' })
    await page.getByTestId('settings-runtime').selectOption(server)
    await page.getByText(`Not installed on ${label}`).first().waitFor({ timeout: 15_000 })
    await shot(page, 'missing')

    await page.getByRole('button', { name: `Install on ${label}` }).first().click()
    await page.getByText(new RegExp(`^Runs on .*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)).last().waitFor({ timeout: 15_000 })
    await shot(page, 'review')
    await page.getByRole('dialog').getByRole('button', { name: 'Install', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden', timeout: 60_000 })
    for (const id of ['fixture-runtime', 'fixture-both']) if ((await record(page, server, id)).runtimeState === 'missing') await installOnRuntime(page, server, id)
    const said = await app.evaluate(() => globalThis.__confirmations.at(-1))
    assert(said.includes(label), said)
    const serverHost = ssh('hostname')
    for (const id of ['fixture-runtime', 'fixture-both']) {
      const seen = await report(page, server, id)
      assert.deepEqual({ placement: seen.placement, user: seen.user, host: seen.host, secret: seen.secret }, { placement: 'runtime', user, host: serverHost, secret: undefined }, id)
      assert.match(seen.undeclaredNetwork, /^refused/)
      assert.equal(seen.nodeAccess, 'none')
    }
    pass('install-on-server', `both run as ${user} on ${serverHost} with none of the desktop's secrets`)
    await shot(page, 'installed')

    const [mine, theirs] = await Promise.all([report(page, LOCAL, 'fixture-runtime'), report(page, server, 'fixture-runtime')])
    assert.deepEqual([mine.user, theirs.user], [me, user])
    await here()
    assert.match(await page.evaluate(() => window.agentkeeper.plugins.invoke('rt-zzzzzzzz', 'fixture-runtime', 'fixture-runtime.report', {}).then(() => 'answered', (error) => error.message)), /not in your list|no longer|unknown/i)
    pass('side-by-side', 'the same plugin id answers from each machine at once; an unknown machine is refused')

    await page.evaluate(() => { location.hash = '#/plugin/fixture-runtime/main' })
    const view = page.frameLocator('iframe[title="Plugin view"]')
    await view.getByText(`answered by ${me} in the runtime`).waitFor({ timeout: 15_000 })
    await page.getByTestId('plugin-machine').selectOption(server)
    await view.getByText(`answered by ${user} in the runtime`).waitFor({ timeout: 15_000 })
    await shot(page, 'view-machine')
    await page.evaluate(() => { location.hash = '#/plugin/fixture-client/main' })
    await view.getByText(`answered by ${me} in the client`).waitFor({ timeout: 15_000 })
    assert.equal(await page.getByTestId('plugin-machine').count(), 0)
    pass('view-machine', 'the menu above a view switches machines; a desktop plugin has no menu')

    await page.evaluate((p) => window.agentkeeper.projects.add(p), `${server}~/home/${user}/src/demo`)
    assert.deepEqual((await report(page, server, 'fixture-runtime')).projects, [`/home/${user}/src/demo`])
    const items = await page.evaluate((id) => window.agentkeeper.workItems.list(id), server)
    assert.deepEqual(items.map((item) => `${item.source}: ${item.title}`).sort(), ['fixture-both: From the runtime', 'fixture-client: From the client', 'fixture-runtime: From the runtime'])
    await here()
    pass('server-data', 'projects and work items come from the server, with the client plugin\'s own beside them')

    await remember(page, server, 'fixture-runtime', 'server value')
    const found = ssh('grep -rl "server value" ~ 2>/dev/null || true')
    assert.equal(found, '', `secret stored in the clear: ${found}`)
    const desktopFiles = fs.readdirSync(profile, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .filter((file) => fs.readFileSync(file).includes('server value'))
    assert.deepEqual(desktopFiles, [])
    pass('server-secret', 'encrypted on the server, absent from the desktop\'s data folder')

    ssh('agentkeeperd stop')
    await here()
    await waitFor(page, async (id) => (await window.agentkeeper.plugins.invoke(id, 'fixture-runtime', 'fixture-runtime.report', {})).secret === 'server value', server, 60_000)
    pass('server-restart', 'the plugin and its secret come back with the runtime, and this computer never noticed')

    await page.evaluate((id) => window.agentkeeper.plugins.uninstall(id, 'fixture-runtime'), LOCAL)
    await install(page, LOCAL, pack('fixture-runtime', '1.1.0', 'runtime'))
    const older = await record(page, server, 'fixture-runtime')
    assert.deepEqual({ state: older.runtimeState, version: older.version, available: older.availableVersion }, { state: 'older', version: '1.0.0', available: '1.1.0' })
    await page.evaluate(() => { location.hash = '#/settings/plugins' })
    await page.getByText(`${label} has an older version`).waitFor({ timeout: 15_000 })
    await shot(page, 'older')
    await installOnRuntime(page, server, 'fixture-runtime')
    const updated = await record(page, server, 'fixture-runtime')
    assert.deepEqual({ state: updated.runtimeState, version: updated.version, status: updated.status }, { state: 'installed', version: '1.1.0', status: 'active' })
    assert.equal((await report(page, server, 'fixture-runtime')).secret, 'server value')
    pass('older-on-server', 'reported, then updated from the desktop\'s package with its secret kept')

    // Collected before any secret exists: everything the app window is ever sent from here on.
    await app.evaluate(({ webContents }) => {
      globalThis.__sent = []
      for (const contents of webContents.getAllWebContents()) {
        const send = contents.send.bind(contents)
        contents.send = (...args) => { globalThis.__sent.push(JSON.stringify(args)); send(...args) }
      }
    })
    const LOCAL_SECRET = 'local-only-credential-1aX'
    const SERVER_SECRET = 'server-only-credential-22bY'
    const holds = (machine) => page.evaluate((id) => window.agentkeeper.plugins.invoke(id, 'fixture-setup', 'fixture-setup.holds', {}), machine)
    await install(page, LOCAL, pack('fixture-setup', '1.0.0', 'runtime', SETTINGS))
    await page.evaluate(async ([id, secret]) => {
      await window.agentkeeper.plugins.setConfig(id, 'fixture-setup', { url: 'https://tracker.example.com', program: '/opt/local/tracker', note: 'free text from this computer' })
      await window.agentkeeper.plugins.setSecret(id, 'fixture-setup', 'token', secret)
    }, [LOCAL, LOCAL_SECRET])
    await page.reload()
    await waitFor(page, () => !!window.agentkeeper)
    await page.evaluate(() => { location.hash = '#/settings/plugins' })
    await page.getByTestId('settings-runtime').selectOption(server)
    await page.getByRole('button', { name: `Install on ${label}` }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Install', exact: true }).click()
    const offer = page.getByTestId('plugin-settings-copy')
    await offer.waitFor({ timeout: 60_000 })
    const offered = await offer.innerText()
    assert(offered.includes('https://tracker.example.com'), offered)
    for (const title of ['Program path', 'Unclassified note', 'Access token']) assert(offered.includes(title), `${title} is not named: ${offered}`)
    for (const value of ['/opt/local/tracker', 'free text', LOCAL_SECRET]) assert(!offered.includes(value), `${value} is shown`)
    await shot(page, 'copy-settings')
    await offer.getByRole('button', { name: 'Copy selected' }).click()
    await offer.waitFor({ state: 'hidden' })
    assert.deepEqual(await page.evaluate((id) => window.agentkeeper.plugins.getConfig(id, 'fixture-setup'), server), { url: 'https://tracker.example.com' })
    assert.deepEqual(await holds(server), { length: 0, tail: '', url: 'https://tracker.example.com', inConfig: false })
    pass('copy-settings', 'only the setting declared plain was copied; the rest was named, not shown')

    const notice = page.getByTestId('plugin-setup-fixture-setup')
    await notice.getByText(`Needs setup on ${label}: Access token`).waitFor({ timeout: 15_000 })
    await shot(page, 'needs-setup')
    await notice.getByRole('button', { name: 'Open settings' }).click()
    await page.getByTestId('plugin-secret-token').getByText('Not set.').waitFor()
    await page.locator('#plugin-setting-token').fill(SERVER_SECRET)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await notice.waitFor({ state: 'hidden', timeout: 15_000 })
    assert.deepEqual(await holds(server), { length: SERVER_SECRET.length, tail: '2bY', url: 'https://tracker.example.com', inConfig: false })
    assert.deepEqual(await holds(LOCAL), { length: LOCAL_SECRET.length, tail: '1aX', url: 'https://tracker.example.com', inConfig: false })
    await page.locator('li', { hasText: 'fixture-setup' }).getByRole('button').last().click()
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
    await page.getByTestId('plugin-secret-token').getByText('Set.', { exact: true }).waitFor()
    assert.equal(await page.locator('#plugin-setting-token').inputValue(), '')
    await shot(page, 'secret-set')
    pass('setup-notice', 'names the missing secret, opens that machine\'s settings, and shows only whether it is set')

    const answers = await page.evaluate(async (machines) => JSON.stringify([
      ...await Promise.all(machines.flatMap((id) => [
        window.agentkeeper.plugins.list(id), window.agentkeeper.plugins.getConfig(id, 'fixture-setup'), window.agentkeeper.plugins.getSettingsOffer(id, 'fixture-setup'),
      ])),
      document.querySelector('#app').__vue_app__._context.provides.VUE_QUERY_CLIENT.getQueryCache().getAll().map((query) => [query.queryKey, query.state.data]),
      { ...localStorage }, { ...sessionStorage }, document.documentElement.outerHTML,
    ]), [LOCAL, server])
    const sent = await app.evaluate(() => globalThis.__sent)
    assert(sent.some((message) => message.includes('settings.changed') && message.includes('fixture-setup')), 'the settings change was not announced')
    const profileFiles = fs.readdirSync(profile, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name))
    for (const secret of [LOCAL_SECRET, SERVER_SECRET]) {
      assert(!answers.includes(secret), 'a secret reached the window')
      assert(!sent.some((message) => message.includes(secret)), 'a secret was sent in an event')
      assert(!log.join('').includes(secret), 'a secret was logged')
      assert.deepEqual(profileFiles.filter((file) => fs.readFileSync(file).includes(secret)), [])
      assert.equal(ssh(`grep -rl -- "${secret}" ~ /tmp 2>/dev/null || true`), '')
    }
    pass('secrets-stay', 'neither secret is in an answer, event, query cache, log, or file on either machine')

    const isolation = ssh('grep -h "plugin-sandbox" -r ~/.local ~/.agentkeeper 2>/dev/null | tail -1 || true')
    console.log(`server sandbox: ${isolation || 'user namespace'}`)
    console.log(`\n${checks} checks passed`)
  } catch (error) {
    for (const page of app.windows()) if (await page.evaluate(() => !!window.agentkeeper).catch(() => false)) await shot(page, 'failure').catch(() => {})
    console.error(log.join('').split('\n').slice(-40).join('\n'))
    throw error
  } finally {
    await app.close().catch(() => {})
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

main().catch((error) => { console.error('FAIL', error); process.exit(1) })
