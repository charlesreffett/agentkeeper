require('./background.cjs')
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const { execFile, execFileSync, spawn } = require('node:child_process')
const fs = require('node:fs')
const https = require('node:https')
const net = require('node:net')
const path = require('node:path')
const { promisify } = require('node:util')
// Run after pnpm build from apps/desktop. Runs a relay, makes a headless runtime reachable only through it, and uses
// that runtime from the real app. Names end in .localhost, so nothing leaves this computer. Throwaway folders, no login,
// mock keychain. --shots=<dir> keeps screenshots. --relay=<link> uses a relay that is already running instead.
const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const shots = option('shots')
if (shots) fs.mkdirSync(shots, { recursive: true })
const desktop = path.resolve(__dirname, '..')
const electron = require('electron')
const cliScript = path.join(desktop, 'out/main/agentkeeperd-cli.js')
// Short, because sockets live in here and socket paths are limited to 104 bytes.
const root = fs.realpathSync(fs.mkdtempSync('/tmp/ak-relay-'))
const at = (...parts) => path.join(root, ...parts)
for (const name of ['app', 'box', 'home', 'one']) fs.mkdirSync(at(name))
execFileSync('git', ['-C', at('one'), 'init', '-q', '-b', 'main'])

const base = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AGENTKEEPER|ELECTRON|XDG|npm)_/.test(k))),
  AGENTKEEPER_STUB_HARNESS: '1', AGENTKEEPER_SECRETS_BACKEND: 'file',
}
const env = { ...base, HOME: at('home'), AGENTKEEPER_DATA_DIR: at('box'), ELECTRON_RUN_AS_NODE: '1' }
const cli = async (...args) => (await promisify(execFile)(electron, [cliScript, ...args], { env, timeout: 30_000 })).stdout
const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
})
async function until(check, what, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    const value = await check()
    if (value) return value
  }
  throw new Error(`timed out waiting for ${what}`)
}
const children = []
async function start(args, ready) {
  const child = spawn(electron, [cliScript, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  child.log = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { child.log += d })
  child.exited = new Promise((resolve) => child.once('exit', resolve))
  children.push(child)
  await until(() => child.log.includes(ready), `${args[0]}: ${ready}`)
  return child
}
async function stop(child) {
  child.kill('SIGTERM')
  const forced = setTimeout(() => child.kill('SIGKILL'), 10_000)
  await child.exited
  clearTimeout(forced)
}

;(async () => {
  const settings = { harnessUpdateChecks: false, locale: 'en' }
  const endpoint = async () => ({ enabled: false, port: await freePort(), mode: 'loopback', tls: { kind: 'self-signed' } })
  fs.writeFileSync(at('app/settings.json'), JSON.stringify({ ...settings, mobileServer: await endpoint() }))
  fs.writeFileSync(at('box/settings.json'), JSON.stringify({ ...settings, mobileServer: await endpoint() }))
  const serve = ['relay', 'serve', '--domain', 'relay.localhost', '--port', String(await freePort()), '--listen', '127.0.0.1']
  let app
  const pass = (name) => console.log(`PASS ${name}`)
  try {
    let relay = option('relay') ? null : await start(serve, 'listening')
    const link = option('relay') ?? (await cli('relay', 'link')).trim()
    if (relay) {
      assert.ok(!relay.log.includes('key='), 'the log holds the link')
      assert.equal(fs.statSync(at('home/.agentkeeper/relay/relay.json')).mode & 0o777, 0o600)
    }
    await start(['run'], 'agentkeeperd:ready')
    await assert.rejects(cli('relay', 'use', link.replace('key=', 'key=x')), /not a relay link/)
    assert.match(await cli('relay', 'use', link), /waiting for a paired device/)
    const offer = JSON.parse(await cli('pair', '--computer', '--enable', '--json')).link
    const addresses = new URL(offer).searchParams.getAll('url')
    assert.equal(addresses.length, 1, `a loopback address was offered: ${addresses}`)
    assert.match(addresses[0], /^https:\/\/r[a-z2-7]{26}\./)
    await until(async () => JSON.parse(await cli('relay', 'status', '--json')).state === 'connected', 'the relay')
    pass('a runtime that listens only on its own computer registers with the relay')

    const status = (pathname, headers = {}) => new Promise((resolve, reject) => {
      https.get(`${addresses[0]}${pathname}`, { rejectUnauthorized: false, headers }, (res) => { res.resume(); resolve(res.statusCode) }).on('error', reject)
    })
    for (const pathname of ['/api/health', '/mcp', '/']) assert.equal(await status(pathname), 404)
    await assert.rejects(status('/ws', { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13' }))
    pass('the token APIs are not reachable through the relay')

    app = await _electron.launch({
      executablePath: electron, timeout: 60_000,
      env: { ...base, AGENTKEEPER_BACKGROUND: '1', AGENTKEEPER_USER_DATA_DIR: at('app'), AGENTKEEPER_DEBUG_PORT: '0' },
      args: ['--use-mock-keychain', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', desktop],
    })
    const page = await app.firstWindow()
    page.setDefaultTimeout(15_000)
    const problems = []
    page.on('pageerror', (error) => problems.push(error.message))
    page.on('dialog', (dialog) => void dialog.accept())
    const id = (name) => page.getByTestId(name)
    const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`), animations: 'disabled' }) }
    await page.waitForFunction(() => window.agentkeeper)
    const added = await page.evaluate((pairingLink) => window.agentkeeper.runtime.add({ name: 'box', target: '', pairingLink }), offer)
    const box = added.id
    const connected = () => page.evaluate(async (runtimeId) => (await window.agentkeeper.runtime.list()).find((r) => r.id === runtimeId)?.state === 'connected', box)
    await until(connected, 'the runtime through the relay')
    const project = `${box}~${at('one')}`
    await page.evaluate((ref) => window.agentkeeper.projects.add(ref), project)
    const session = await page.evaluate((projectPath) => window.agentkeeper.sessions.start({ projectPath, initialPrompt: 'Hello there', harnessId: 'stub', model: 'stub' }), project)
    assert.ok(session.startsWith(`${box}~`))
    pass('the app runs a session on it through the relay')

    if (relay) {
      await stop(relay)
      await until(async () => !await connected(), 'the lost connection')
      await until(async () => /error/.test(await cli('relay', 'status')), 'the reported problem')
      relay = await start(serve, 'listening')
      await page.evaluate((runtimeId) => window.agentkeeper.runtime.reconnect(runtimeId), box)
      await until(connected, 'the connection after a restart', 90_000)
      pass('everything reconnects after the relay restarts')
    }

    await page.evaluate(() => { location.hash = '#/settings/machines' })
    await page.locator('[data-testid=runtime-row][data-runtime-id="local"]').getByTestId('runtime-label').click()
    await id('runtime-tab-sharing').click()
    await id('relay-link').fill('agentkeeper://relay?v=1')
    await page.getByText('This is not a relay link').waitFor()
    await id('relay-link').fill(link)
    await shot('relay-form')
    await id('relay-use').click()
    await id('relay-state').waitFor()
    assert.equal(await id('relay-state').getAttribute('data-state'), 'waiting')
    await id('computer-link-create').click()
    await page.locator('[data-testid=relay-state][data-state=connected]').waitFor()
    await shot('relay-connected')
    assert.ok(!(await id('relay').innerText()).includes('key='))
    await id('relay-remove').click()
    await id('relay-remove-confirm').click()
    await id('relay-link').waitFor()
    pass('settings turn a relay on and off')

    const name = async () => JSON.parse(await cli('relay', 'status', '--json')).url
    const before = await name()
    await cli('relay', 'off')
    await until(async () => !await connected(), 'the connection to end')
    await cli('relay', 'use', link)
    assert.equal(await name(), before)
    await until(connected, 'the same device again', 90_000)
    pass('turning the relay off cuts devices off, and turning it on again restores them')

    const [device] = JSON.parse(await cli('devices', '--json'))
    // Without anything left that could sign in, the runtime would hang up instead of refusing.
    await cli('pair', '--json')
    await cli('devices', 'revoke', device.id)
    await until(() => page.evaluate(async (runtimeId) => (await window.agentkeeper.runtime.list()).find((r) => r.id === runtimeId)?.failure === 'auth', box), 'the revocation')
    pass('revoking works through the relay')
    assert.deepEqual(problems, [])
  } catch (error) {
    if (shots && app) await (await app.firstWindow()).screenshot({ path: path.join(shots, 'failed.png') }).catch(() => {})
    for (const child of children) console.error(child.spawnargs.slice(2, 4).join(' '), child.log.slice(-2500))
    console.error(error)
    process.exitCode = 1
  } finally {
    await app?.close().catch(() => {})
    await Promise.all(children.filter((child) => child.exitCode === null).map(stop))
    fs.rmSync(root, { recursive: true, force: true })
  }
})()
