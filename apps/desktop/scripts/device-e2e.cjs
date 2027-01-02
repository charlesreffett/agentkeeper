const assert = require('node:assert/strict')
const { execFile, execFileSync, spawn } = require('node:child_process')
const fs = require('node:fs')
const net = require('node:net')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { promisify } = require('node:util')
const { newDeviceKey, pair, parseLink, signIn } = require('./device-client.cjs')
// Run after pnpm build from apps/desktop. Starts a headless runtime with the
// stub harness in throwaway folders, pairs devices through the CLI, and tries
// to get past their limits. No desktop app, login, or keychain is involved.
const run = promisify(execFile)
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ak-dev-'))
const at = (name) => path.join(root, name)
for (const name of ['home', 'data', 'project']) fs.mkdirSync(at(name))
execFileSync('git', ['-C', at('project'), 'init', '-q', '-b', 'main'])

const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AGENTKEEPER|ELECTRON|XDG|npm)_/.test(k))),
  HOME: at('home'), AGENTKEEPER_DATA_DIR: at('data'), AGENTKEEPER_SECRETS_BACKEND: 'file', AGENTKEEPER_STUB_HARNESS: '1',
  AGENTKEEPER_STUB_DELAY_MS: '10', ELECTRON_RUN_AS_NODE: '1',
}
const electron = require('electron')
const script = path.resolve(__dirname, '../out/main/agentkeeperd-cli.js')
const cli = async (...args) => (await run(electron, [script, ...args], { env, timeout: 30_000 })).stdout
const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
})
async function until(check, what) {
  for (const end = Date.now() + 15_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    const value = await check()
    if (value) return value
  }
  throw new Error(`timed out waiting for ${what}`)
}
const forbidden = { status: 403 }

;(async () => {
  const port = await freePort()
  // `none` was the stored default for phones; a server must not honor it.
  fs.writeFileSync(at('data/settings.json'), JSON.stringify({ mobileServer: { enabled: false, port, mode: 'loopback', tls: { kind: 'none' } } }))
  const daemon = spawn(electron, [script, 'run'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  daemon.stdout.on('data', (d) => { log += d })
  daemon.stderr.on('data', (d) => { log += d })
  const exited = new Promise((resolve) => daemon.once('exit', resolve))
  try {
    await until(() => log.includes('agentkeeperd:ready'), 'the runtime')
    await assert.rejects(cli('pair'), /agentkeeperd up/)
    await assert.rejects(cli('up'), /no terminal to ask in/)
    const setup = await cli('up', '--yes')
    assert.match(setup, /No service can be installed here/)
    assert.match(setup, /network: +off[^]*Only SSH can reach/)
    assert.match(await cli('status'), /service: +not installed\nnetwork: +off\nrelay: +none\ndevices: +0 paired/)
    await assert.rejects(cli('pair'), /agentkeeperd up/)
    const list = async () => JSON.parse(await cli('project', 'list', '--json')).map((entry) => entry.path)
    assert.match(await cli('project', 'add', at('project')), /^added project /)
    assert.match(await cli('project', 'add', at('project')), /^already added/)
    await assert.rejects(cli('project', 'add', at('nowhere')), /nowhere/)
    assert.deepEqual(await list(), [at('project')])
    assert.match(await cli('project', 'remove', 'project'), /^removed project /)
    assert.deepEqual([await list(), fs.existsSync(at('project/.git'))], [[], true])
    fs.mkdirSync(at('short-lived'))
    await cli('project', 'add', at('short-lived'))
    fs.rmdirSync(at('short-lived'))
    assert.match(await cli('project', 'remove', at('short-lived')), /^removed short-lived/)
    console.log('project: added, listed, and removed without touching its files')
    console.log('up: reports the setup and opens nothing by itself')
    const shown = await cli('pair', '--enable')
    assert.match(shown, new RegExp(`This device will act as ${os.userInfo().username}@`))
    const unused = parseLink(/agentkeeper:\/\/\S+/.exec(shown)[0])
    const offer = async (...args) => JSON.parse(await cli('pair', '--json', ...args))
    await assert.rejects(new Promise((resolve, reject) => { http.get(`http://127.0.0.1:${port}/api/health`, resolve).on('error', reject) }))
    console.log('server: pairing needs phone access, which is never plain HTTP')

    const first = await offer()
    const { urls: [url], fingerprint } = parseLink(first.link)
    const key = newDeviceKey()
    const phone = await pair(first.link, key, 'Test phone')
    const { id } = phone.welcome.device
    assert.deepEqual([phone.welcome.device.scopes, phone.welcome.device.maxAccess], [['read', 'control'], 'ask'])
    await assert.rejects(pair(first.link, newDeviceKey(), 'Second'), /wrong, used, or expired/)
    assert.ok(!log.includes(parseLink(first.link).secret))
    assert.match(await cli('devices'), /connected .*max ask.*Test phone/)
    const again = await signIn(url, fingerprint, key, id)
    await assert.rejects(signIn(url, fingerprint, newDeviceKey(), id), /Unknown or revoked/)
    console.log('pairing: one use, and only the registered key signs in')

    const adminLink = (await offer('--scopes', 'admin')).link
    const admin = await pair(adminLink, newDeviceKey(), 'Admin')
    const runtime = (method, ...params) => admin.call('runtime.call', { method, params })
    await runtime('projects:add', at('project'))
    const project = at('project')

    await phone.call('events.subscribe', { topics: ['*'] })
    const { sessionId } = await phone.call('sessions.create', { projectPath: project, prompt: 'approval please' })
    const transcript = async (id) => JSON.stringify(phone.events.filter((e) => e.topic === 'session.event' && e.payload.sessionId === id))
    const [approval] = await until(async () => { const list = await phone.call('approvals.list', { sessionId }); return list.length && list }, 'an approval')
    await assert.rejects(phone.call('approvals.decide', { id: approval.id, optionId: 'allow' }), forbidden)
    await phone.call('approvals.decide', { id: approval.id, optionId: 'deny' })
    await until(async () => (await transcript(sessionId)).includes('approval denied'), 'the refusal')
    await phone.call('sessions.input', { id: sessionId, text: 'hello again' })
    await until(async () => (await transcript(sessionId)).includes('hello again'), 'a second turn')
    assert.ok(phone.events.every((e) => !/^(terminal|settings|mobile)\./.test(e.topic)))
    console.log('control device: starts, follows, and messages a session that asks, but cannot approve its command')

    await assert.rejects(phone.call('sessions.create', { projectPath: project, prompt: 'x', permissionMode: 'bypassPermissions' }), forbidden)
    await assert.rejects(phone.call('sessions.create', { projectPath: '/', prompt: 'x' }), { status: 404 })
    const full = (await admin.call('sessions.create', { projectPath: project, prompt: 'owner work', permissionMode: 'bypassPermissions' })).sessionId
    await until(async () => (await admin.call('sessions.status', { id: full })).status === 'idle', 'the full-access turn')
    for (const [method, params] of [
      ['sessions.input', { id: full, text: 'x' }], ['sessions.input', { id: full, text: 'x', delivery: 'steer' }], ['sessions.delete', { id: full }],
      ['runtime.call', { method: 'sessions:setPermissionMode', params: [sessionId, 'bypassPermissions'] }],
      ['runtime.call', { method: 'remote:createPairingCode', params: [{ scopes: ['admin'], maxAccess: 'full' }] }],
      ['harnessUpdates.run', { harnessId: 'stub' }],
    ]) await assert.rejects(phone.call(method, params), forbidden, method)
    await assert.rejects(phone.call('voice.transcribe', { audio: { $ak: 'bytes', v: 'AAAA' } }), { status: 503 })

    // Raised by an admin afterwards, the same session is out of reach.
    await until(async () => (await phone.call('sessions.status', { id: sessionId })).status === 'idle', 'the session to settle')
    await runtime('sessions:setPermissionMode', sessionId, 'bypassPermissions')
    await assert.rejects(phone.call('sessions.input', { id: sessionId, text: 'approval' }), forbidden)
    console.log('control device: cannot start, reach, raise, or follow a session into full access')

    await assert.rejects(admin.call('runtime.call', { method: 'internal:pluginStore.get' }), /Method not found/)
    const devices = JSON.parse(await cli('devices', '--json'))
    assert.equal(devices.length, 2)
    await cli('devices', 'revoke', id)
    assert.deepEqual(await Promise.all([phone.closed, again.closed]), [4403, 4403])
    await assert.rejects(signIn(url, fingerprint, key, id), /Unknown or revoked/)
    await assert.rejects(cli('devices', 'revoke', id), /no paired device/)
    const audit = await runtime('remote:listAudit', 200)
    assert.ok(audit.some((e) => e.deviceName === 'Test phone' && e.action === 'sessions.create' && e.result === 'denied'))
    console.log('revocation: live connections closed, later ones refused, activity recorded by name')

    // The last credential gone closes the port; an unused code is one.
    await runtime('remote:cancelPairingCode', unused.codeId)
    await cli('devices', 'revoke', admin.welcome.device.id)
    await until(async () => {
      const closed = await new Promise((resolve) => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); resolve(false) }).on('error', () => resolve(true)) })
      return closed
    }, 'the port to close')
    console.log('port: closed once nothing can use it')
  } catch (error) {
    console.error(log.split('\n').slice(-40).join('\n'))
    throw error
  } finally {
    daemon.kill('SIGTERM')
    const forced = setTimeout(() => daemon.kill('SIGKILL'), 10_000)
    await exited
    clearTimeout(forced)
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
})().catch((error) => { console.error(error); process.exitCode = 1 })
