const assert = require('node:assert/strict')
const { execFile, execFileSync, spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { promisify } = require('node:util')
const { newDeviceKey, pair } = require('./device-client.cjs')
// Run after pnpm build from apps/desktop, on a Mac with Xcode and an iOS
// simulator runtime. Starts two headless runtimes with the stub harness in
// throwaway folders and a simulator of its own, then lets the app's UI test
// drive the phone. The test asks this script for whatever a person would do on
// the computer. --shots=<dir> keeps screenshots. The home runtime is reachable
// only through a relay; --relay-domain=127-0-0-1.sslip.io gives that a public
// name, which iOS holds to stricter rules, and needs internet DNS.
const run = promisify(execFile)
const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ak-ios-'))
const project = path.resolve(__dirname, '../../ios/AgentKeeperRemote/AgentKeeperRemote.xcodeproj')
const electron = require('electron')
const script = path.resolve(__dirname, '../out/main/agentkeeperd-cli.js')

const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
})
async function until(check, what) {
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    const value = await check()
    if (value) return value
  }
  throw new Error(`timed out waiting for ${what}`)
}

class Runtime {
  constructor(name) {
    this.name = name
    this.at = (part) => path.join(root, name, part)
    for (const part of ['home', 'data', `project-${name}`]) fs.mkdirSync(this.at(part), { recursive: true })
    execFileSync('git', ['-C', this.at(`project-${name}`), 'init', '-q', '-b', 'main'])
    this.env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AGENTKEEPER|ELECTRON|XDG|npm)_/.test(k))),
      HOME: this.at('home'), AGENTKEEPER_DATA_DIR: this.at('data'), AGENTKEEPER_SECRETS_BACKEND: 'file', AGENTKEEPER_STUB_HARNESS: '1',
      AGENTKEEPER_STUB_DELAY_MS: '10', ELECTRON_RUN_AS_NODE: '1',
      // Only the stub: probing the agents installed on this Mac takes a while.
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin', SHELL: '/bin/sh',
    }
    this.log = ''
  }

  async start() {
    let log = ''
    this.daemon = spawn(electron, [script, 'run'], { env: this.env, stdio: ['ignore', 'pipe', 'pipe'] })
    for (const stream of [this.daemon.stdout, this.daemon.stderr]) stream.on('data', (d) => { log += d; this.log += d })
    this.exited = new Promise((resolve) => this.daemon.once('exit', resolve))
    await until(() => log.includes('agentkeeperd:ready'), `runtime ${this.name}`)
  }

  async stop() {
    if (!this.daemon) return
    this.daemon.kill('SIGTERM')
    const forced = setTimeout(() => this.daemon.kill('SIGKILL'), 10_000)
    await this.exited
    clearTimeout(forced)
    this.daemon = null
  }

  async cli(...args) { return (await run(electron, [script, ...args], { env: this.env, timeout: 30_000 })).stdout }

  async link(...args) { return JSON.parse(await this.cli('pair', '--json', ...args)).link }

  async setUp(relayLink) {
    fs.writeFileSync(this.at('data/settings.json'), JSON.stringify({ mobileServer: { enabled: false, port: await freePort(), mode: 'loopback', tls: { kind: 'self-signed' } } }))
    await this.start()
    await this.cli('pair', '--enable')
    // An owner's client, to prepare what the phone will find.
    this.ownerKey = newDeviceKey()
    this.owner = await pair(await this.link('--scopes', 'admin'), this.ownerKey, 'Owner')
    if (relayLink) await this.cli('relay', 'use', relayLink)
    await this.ask('projects:add', this.at(`project-${this.name}`))
    await this.owner.call('sessions.create', { projectPath: this.at(`project-${this.name}`), prompt: `full access on ${this.name}`, permissionMode: 'bypassPermissions' })
  }

  ask(method, ...params) { return this.owner.call('runtime.call', { method, params }) }
}

class Relay extends Runtime {
  async start() {
    const serve = ['relay', 'serve', '--domain', option('relay-domain') ?? 'relay.localhost', '--port', String(await freePort()), '--listen', '127.0.0.1']
    this.daemon = spawn(electron, [script, ...serve], { env: this.env, stdio: ['ignore', 'pipe', 'pipe'] })
    for (const stream of [this.daemon.stdout, this.daemon.stderr]) stream.on('data', (d) => { this.log += d })
    this.exited = new Promise((resolve) => this.daemon.once('exit', resolve))
    await until(() => this.log.includes('listening'), 'the relay')
    return (await this.cli('relay', 'link')).trim()
  }
}

const relay = new Relay('relay')
const work = new Runtime('work')
const home = new Runtime('home')
let lastLink = ''
const remember = (link) => { lastLink = link; return link }

// What the test may ask for, as `POST /<name>`; the answer is plain text.
const steps = {
  identity: () => work.owner.welcome.runtime.identity,
  'limited-link': async () => remember(await work.link()),
  'admin-link': async () => remember(await work.link('--scopes', 'admin')),
  'home-link': async () => remember(await home.link()),
  'used-link': () => lastLink,
  'token-link': async () => {
    const { secret } = await work.ask('remote:issueToken', { name: 'Old phone', client: 'mobile', scopes: ['read', 'control'] })
    const { searchParams } = new URL(await work.link())
    return `agentkeeper://pair?url=${encodeURIComponent(searchParams.get('url'))}&token=${secret}&fp=${searchParams.get('fp')}`
  },
  devices: async () => (await work.cli('devices')).split('\n').filter((line) => line.includes('Test phone')).length.toString(),
  'revoke-phone': async () => {
    const phones = JSON.parse(await work.cli('devices', '--json')).filter((d) => d.name === 'Test phone')
    assert.equal(phones.length, 1, 'pairing again should have removed the earlier device')
    await work.cli('devices', 'revoke', phones[0].id)
    return 'ok'
  },
  'stop-home': async () => { await home.stop(); return 'ok' },
  'start-home': async () => { await home.start(); return 'ok' },
}

const control = http.createServer(async (req, res) => {
  const name = req.url.slice(1)
  try {
    if (req.method !== 'POST' || !Object.hasOwn(steps, name)) { res.writeHead(404).end(); return }
    res.end(await steps[name]())
  } catch (error) {
    console.error(`step ${name}:`, error)
    res.writeHead(500).end(String(error))
  }
})

async function makeSimulator() {
  const { runtimes } = JSON.parse((await run('xcrun', ['simctl', 'list', 'runtimes', 'available', '-j'])).stdout)
  const newestFirst = runtimes.filter((r) => r.platform === 'iOS').sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))
  // Xcode can list a runtime whose image is gone, so go by what works.
  for (const runtime of newestFirst) {
    const phone = runtime.supportedDeviceTypes.filter((t) => t.productFamily === 'iPhone').sort((a, b) => b.minRuntimeVersion - a.minRuntimeVersion)[0]
    const made = await run('xcrun', ['simctl', 'create', `ak-ios-e2e-${process.pid}`, phone.identifier, runtime.identifier]).catch(() => null)
    if (made) return { id: made.stdout.trim(), name: `${phone.name}, iOS ${runtime.version}` }
  }
  throw new Error('no usable iOS simulator runtime is installed')
}

;(async () => {
  let simulator
  try {
    const booted = makeSimulator().then(async (made) => { simulator = made; await run('xcrun', ['simctl', 'bootstatus', made.id, '-b'], { timeout: 300_000 }) })
    const relayLink = await relay.start()
    await Promise.all([booted, work.setUp(), home.setUp(relayLink)])
    assert.match(new URL(await home.link()).searchParams.getAll('url').join(), /^https:\/\/r[a-z2-7]{26}\.[^,]+$/, 'home has another address than the relay')
    await new Promise((resolve) => control.listen(0, '127.0.0.1', resolve))
    console.log(`ready: two runtimes and ${simulator.name}`)

    const results = path.join(root, 'results.xcresult')
    const test = spawn('xcodebuild', [
      'test', '-project', project, '-scheme', 'AgentKeeperRemoteE2E', '-destination', `id=${simulator.id}`,
      '-derivedDataPath', option('derived-data') ?? path.join(root, 'derived'), '-resultBundlePath', results, 'CODE_SIGN_IDENTITY=-',
    ], { env: { ...process.env, TEST_RUNNER_AK_E2E_CONTROL: `http://127.0.0.1:${control.address().port}` }, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    for (const stream of [test.stdout, test.stderr]) stream.on('data', (d) => { output += d; for (const line of String(d).split('\n')) if (/e2e:|error:/.test(line)) console.log(line.trim()) })
    const code = await new Promise((resolve) => test.once('exit', resolve))
    if (option('shots') && fs.existsSync(results)) {
      await run('xcrun', ['xcresulttool', 'export', 'attachments', '--path', results, '--output-path', path.resolve(option('shots'))])
    }
    if (code !== 0) { console.error(output.split('\n').slice(-60).join('\n')); throw new Error(`the UI test failed (${code})`) }
    for (const runtime of [work, home]) assert.ok(!runtime.log.includes(new URL(lastLink).searchParams.get('code').split('.')[1]))
    console.log('passed')
  } catch (error) {
    for (const runtime of [relay, work, home]) console.error(`--- ${runtime.name}\n${runtime.log.split('\n').slice(-20).join('\n')}`)
    throw error
  } finally {
    control.closeAllConnections()
    control.close()
    await Promise.all([work.stop(), home.stop()])
    await relay.stop()
    if (simulator) {
      await run('xcrun', ['simctl', 'shutdown', simulator.id]).catch(() => {})
      await run('xcrun', ['simctl', 'delete', simulator.id])
    }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
})().catch((error) => { console.error(error); process.exitCode = 1 })
