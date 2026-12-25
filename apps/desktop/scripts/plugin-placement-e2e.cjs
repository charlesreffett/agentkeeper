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
// placement and checks where each runs, first on this computer, then with the
// desktop connected to the lab. --target=<host> picks another lab host;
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
function pack(id, version, placement) {
  const zip = new AdmZip()
  zip.addFile('manifest.json', Buffer.from(JSON.stringify({
    schema_version: 1, id, name: id, version, entry: 'index.js', ...(placement ? { backend_placement: placement } : {}),
    permissions: ['commands', 'nativeProcess', 'network', 'projects', 'secrets', 'ui', 'workItems'],
    network: { hosts: ['https://api.github.com'] },
    renderer: { entry: 'renderer.js', views: ['main'] },
  })))
  zip.addFile('index.js', Buffer.from(SOURCE.replaceAll('%ID%', id)))
  zip.addFile('renderer.js', Buffer.from(`/* ${id} ${version} */`))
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

async function connect(app, page, connection) {
  void page.evaluate((next) => { window.agentkeeper.runtime.setConnection(next).catch(() => {}) }, connection).catch(() => {})
  await page.waitForEvent('load', { timeout: 60_000 })
  const next = await freshPage(app)
  await waitFor(next, async (kind) => {
    const info = await window.agentkeeper.runtime.info()
    return info.state === 'connected' && info.connection.kind === kind
  }, connection.kind, 60_000)
  return next
}

const install = (page, filePath) => page.evaluate(async (file) => {
  const { token } = await window.agentkeeper.plugins.prepareAkpInstall({ filePath: file })
  await window.agentkeeper.plugins.confirmAkpInstall(token)
}, filePath)
const installOnRuntime = (page, id) => page.evaluate(async (plugin) => {
  const { token } = await window.agentkeeper.plugins.prepareRuntimeInstall(plugin)
  await window.agentkeeper.plugins.confirmAkpInstall(token)
}, id)
const report = (page, id) => page.evaluate((plugin) => window.agentkeeper.plugins.invoke(plugin, `${plugin}.report`, {}), id)
const failure = (page, id) => page.evaluate((plugin) => window.agentkeeper.plugins.invoke(plugin, `${plugin}.report`, {}).then(() => 'answered', (error) => error.message), id)
const record = (page, id) => page.evaluate(async (plugin) => {
  const found = (await window.agentkeeper.plugins.list()).find((candidate) => candidate.id === plugin)
  return found ? { version: found.version, placement: found.placement, status: found.status, enabled: found.enabled, runtimeState: found.runtimeState, availableVersion: found.availableVersion } : null
}, id)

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
    let page = await freshPage(app)
    await waitFor(page, async () => (await window.agentkeeper.runtime.info()).state === 'connected')
    // The native confirmation is the one step a script cannot click; keep what it said.
    await app.evaluate(({ dialog }) => {
      globalThis.__confirmations = []
      dialog.showMessageBox = async (...args) => { globalThis.__confirmations.push(args.at(-1).detail); return { response: 1, checkboxChecked: false } }
    })

    await install(page, pack('fixture-client', '1.0.0'))
    await install(page, pack('fixture-runtime', '1.0.0', 'runtime'))
    await install(page, pack('fixture-both', '1.0.0', 'both'))
    const me = os.userInfo().username
    for (const [id, placement] of [['fixture-client', 'client'], ['fixture-runtime', 'runtime'], ['fixture-both', 'runtime']]) {
      const seen = await report(page, id)
      assert.equal(seen.placement, placement, id)
      assert.equal(seen.user, me)
      assert.match(seen.undeclaredNetwork, /^refused/)
      assert.equal(seen.nodeAccess, 'none')
      await page.evaluate((plugin) => window.agentkeeper.plugins.invoke(plugin, `${plugin}.remember`, { token: `local ${plugin}` }), id)
      assert.equal((await report(page, id)).secret, `local ${id}`)
    }
    pass('local-placements', `client in the desktop, runtime and both in the local runtime, all as ${me}`)
    const bundle = await page.evaluate(() => window.agentkeeper.plugins.getRendererBundle('fixture-runtime', 'main'))
    assert.match(bundle.script, /fixture-runtime 1\.0\.0/)
    pass('renderer-bundle', 'the view of a runtime plugin loads in the desktop')

    page = await connect(app, page, { kind: 'ssh', target })
    const missing = await record(page, 'fixture-runtime')
    assert.deepEqual({ state: missing.runtimeState, enabled: missing.enabled }, { state: 'missing', enabled: false })
    const label = await page.evaluate(async () => (await window.agentkeeper.runtime.info()).label)
    assert.match(await failure(page, 'fixture-runtime'), new RegExp(`fixture-runtime is not installed on ${user}@`))
    assert.equal((await report(page, 'fixture-client')).user, me)
    assert.equal((await report(page, 'fixture-both')).placement, 'client')
    pass('missing-on-server', `reported as not installed on ${label}; client plugin still runs here`)
    await page.evaluate(() => { location.hash = '#/settings/plugins' })
    await page.getByText(`Not installed on ${label}`).first().waitFor({ timeout: 15_000 })
    await shot(page, 'missing')

    await page.getByRole('button', { name: `Install on ${label}` }).first().click()
    await page.getByText(new RegExp(`^Runs on .*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)).last().waitFor({ timeout: 15_000 })
    await shot(page, 'review')
    await page.getByRole('dialog').getByRole('button', { name: 'Install', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden', timeout: 60_000 })
    for (const id of ['fixture-runtime', 'fixture-both']) if ((await record(page, id)).runtimeState === 'missing') await installOnRuntime(page, id)
    const said = await app.evaluate(() => globalThis.__confirmations.at(-1))
    assert(said.includes(label), said)
    const serverHost = ssh('hostname')
    for (const id of ['fixture-runtime', 'fixture-both']) {
      const seen = await report(page, id)
      assert.deepEqual({ placement: seen.placement, user: seen.user, host: seen.host, secret: seen.secret }, { placement: 'runtime', user, host: serverHost, secret: undefined }, id)
      assert.match(seen.undeclaredNetwork, /^refused/)
      assert.equal(seen.nodeAccess, 'none')
    }
    const client = await report(page, 'fixture-client')
    assert.equal(client.placement, 'client')
    assert.equal(client.secret, 'local fixture-client')
    pass('install-on-server', `both run as ${user} on ${serverHost} with none of the desktop's secrets; the client plugin kept its own`)
    await shot(page, 'installed')

    await page.evaluate((p) => window.agentkeeper.projects.add(p), `/home/${user}/src/demo`)
    assert.deepEqual((await report(page, 'fixture-runtime')).projects, [`/home/${user}/src/demo`])
    const items = await page.evaluate(() => window.agentkeeper.workItems.list())
    assert.deepEqual(items.map((item) => `${item.source}: ${item.title}`).sort(), ['fixture-both: From the runtime', 'fixture-client: From the client', 'fixture-runtime: From the runtime'])
    pass('server-data', 'projects and work items come from the server, with the client plugin\'s own beside them')

    await page.evaluate(() => window.agentkeeper.plugins.invoke('fixture-runtime', 'fixture-runtime.remember', { token: 'server value' }))
    const found = ssh('grep -rl "server value" ~ 2>/dev/null || true')
    assert.equal(found, '', `secret stored in the clear: ${found}`)
    const desktopFiles = fs.readdirSync(profile, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .filter((file) => fs.readFileSync(file).includes('server value'))
    assert.deepEqual(desktopFiles, [])
    pass('server-secret', 'encrypted on the server, absent from the desktop\'s data folder')

    ssh('agentkeeperd stop')
    await waitFor(page, async () => (await window.agentkeeper.plugins.invoke('fixture-runtime', 'fixture-runtime.report', {})).secret === 'server value', null, 60_000)
    pass('server-restart', 'the plugin and its secret come back with the runtime')

    page = await connect(app, page, { kind: 'local' })
    assert.deepEqual({ ...(await report(page, 'fixture-runtime')), language: undefined }, { placement: 'runtime', language: undefined, user: me, host: os.hostname(), projects: [], secret: 'local fixture-runtime', undeclaredNetwork: (await report(page, 'fixture-runtime')).undeclaredNetwork, nodeAccess: 'none' })
    await page.evaluate(() => window.agentkeeper.plugins.uninstall('fixture-runtime'))
    await install(page, pack('fixture-runtime', '1.1.0', 'runtime'))
    page = await connect(app, page, { kind: 'ssh', target })
    const older = await record(page, 'fixture-runtime')
    assert.deepEqual({ state: older.runtimeState, version: older.version, available: older.availableVersion }, { state: 'older', version: '1.0.0', available: '1.1.0' })
    await page.evaluate(() => { location.hash = '#/settings/plugins' })
    await page.getByText(`${label} has an older version`).waitFor({ timeout: 15_000 })
    await shot(page, 'older')
    await installOnRuntime(page, 'fixture-runtime')
    const updated = await record(page, 'fixture-runtime')
    assert.deepEqual({ state: updated.runtimeState, version: updated.version, status: updated.status }, { state: 'installed', version: '1.1.0', status: 'active' })
    assert.equal((await report(page, 'fixture-runtime')).secret, 'server value')
    pass('older-on-server', 'reported, then updated from the desktop\'s package with its secret kept')

    const isolation = ssh('grep -h "plugin-sandbox" -r ~/.local ~/.agentkeeper 2>/dev/null | tail -1 || true')
    console.log(`server sandbox: ${isolation || 'user namespace'}`)
    console.log(`\n${checks} checks passed`)
  } catch (error) {
    console.error(log.join('').split('\n').slice(-40).join('\n'))
    throw error
  } finally {
    await app.close().catch(() => {})
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

main().catch((error) => { console.error('FAIL', error); process.exit(1) })
