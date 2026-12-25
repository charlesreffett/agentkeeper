const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const { execFileSync, spawn } = require('node:child_process')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const readline = require('node:readline')
// Remote previews against the runtime lab. Run after pnpm build from
// apps/desktop, with the lab up (scripts/runtime-lab/lab.sh start).
//
//   node scripts/previews-e2e/run.cjs [--shots=<dir>]
//
// The same dev server runs in the lab as "box" and on this computer as "mac",
// on the same port. Remote sessions must only ever reach "box".
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const shots = arg('shots')
const PORT = Number(arg('port') ?? 5273)
const lab = process.env.AGENTKEEPER_LAB_NAME
const sshConfig = path.resolve(__dirname, '../../../../scripts/runtime-lab', lab && lab !== 'agentkeeper-lab' ? `.state-${lab}` : '.state', 'ssh_config')
assert(fs.existsSync(sshConfig), `no lab ssh_config at ${sshConfig}; run lab.sh start first`)
const fixture = path.join(__dirname, 'dev-server.cjs')
const project = '/home/alice/src/demo'

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-previews-e2e-'))
const bin = path.join(profile, 'bin')
fs.mkdirSync(bin)
fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/sh\nexec /usr/bin/ssh -F '${sshConfig}' "$@"\n`, { mode: 0o755 })

const ssh = (user, command, input) => execFileSync('/usr/bin/ssh', ['-F', sshConfig, `lab-${user}`, command], { encoding: 'utf8', ...(input === undefined ? {} : { input }) })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
})

async function until(what, check, timeout = 30_000) {
  const deadline = Date.now() + timeout
  let last
  while (Date.now() < deadline) {
    try { last = await check() } catch (error) { last = `error: ${error.message}` }
    if (last && !(typeof last === 'string' && last.startsWith('error: '))) return last
    await sleep(150)
  }
  throw new Error(`timed out waiting for ${what}; last: ${JSON.stringify(last)}`)
}

/** A second client of alice's runtime, for calling an agent's tools the way a harness does. */
async function labClient() {
  const child = spawn('/usr/bin/ssh', ['-F', sshConfig, 'lab-alice', 'agentkeeperd connect --stdio'], { stdio: ['pipe', 'pipe', 'inherit'] })
  const pending = new Map()
  let next = 1
  let ready
  const connected = new Promise((resolve) => { ready = resolve })
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const frame = JSON.parse(line)
    if (frame.method === 'runtime.bridgeReady') return ready(frame.params)
    const entry = pending.get(frame.id)
    if (!entry) return
    pending.delete(frame.id)
    if (frame.error) entry.reject(new Error(frame.error.message))
    else entry.resolve(frame.result)
  })
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = next++
    pending.set(id, { resolve, reject })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
  const { protocol } = await connected
  await request('runtime.hello', { protocol, client: { name: 'previews-e2e', capabilities: [] } })
  return { request, close: () => child.kill() }
}

async function main() {
  const mac = spawn(process.execPath, [fixture, 'mac', String(PORT)], { env: { ...process.env, PORT: '' }, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((resolve, reject) => { mac.stdout.once('data', resolve); mac.once('exit', () => reject(new Error(`port ${PORT} is taken on this computer; pass --port=`))) })
  const macHits = async () => Number(await (await fetch(`http://localhost:${PORT}/hits`)).text())

  ssh('alice', 'cat > ~/dev-server.cjs', fs.readFileSync(fixture, 'utf8'))
  ssh('alice', `mkdir -p ${project}/.agentkeeper && cat > ${project}/.agentkeeper/project.json`, JSON.stringify({
    actions: {
      dev: { run: `echo starting the box server; exec /opt/agentkeeper/node/bin/node ~/dev-server.cjs box ${PORT}`, port: PORT },
      check: { run: 'echo checked on $(hostname) as $(whoami)' },
    },
  }))
  ssh('alice', 'mkdir -p ~/huge ~/locked ~/src/demo/sub && touch ~/a-file.txt && cd ~/huge && seq -f "dir%05g" 1 3000 | xargs mkdir -p; chmod 000 ~/locked')

  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ELECTRON_') && !k.startsWith('npm_')))
  const app = await _electron.launch({
    executablePath: path.resolve(__dirname, '../../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
    args: [path.resolve(__dirname, '../..')],
    env: { ...env, PATH: `${bin}:${env.PATH}`, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: String(await freePort()) },
    timeout: 60_000,
  })
  let agent
  let count = 0
  const pass = (name, detail) => { count++; console.log(`PASS ${name} — ${detail}`) }
  let page
  const shot = async (name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }) } }

  async function freshPage() {
    page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await page.waitForFunction(() => !!window.agentkeeper, null, { timeout: 30_000 })
    return page
  }
  async function connect(connection) {
    void page.evaluate((c) => { window.agentkeeper.runtime.setConnection(c).catch(() => {}) }, connection).catch(() => {})
    await page.waitForEvent('load', { timeout: 60_000 }).catch(() => {})
    await freshPage()
    return until(`the ${connection.target ?? 'local'} runtime`, () => page.evaluate(async (kind) => {
      const info = await window.agentkeeper.runtime.info()
      return info.state === 'connected' && info.connection.kind === kind ? info : null
    }, connection.kind), 60_000)
  }
  const startSession = (projectPath) => page.evaluate((p) => window.agentkeeper.sessions.start({ projectPath: p, initialPrompt: 'hello', harnessId: 'stub', model: 'stub', permissionMode: 'bypassPermissions' }), projectPath)
  /** Runs script in the page a tab shows, from the main process. */
  const inTab = async (session, tabId, expression) => {
    const tab = await tabOf(session, tabId)
    return app.evaluate(({ webContents }, { url, expression }) => {
      const guest = webContents.getAllWebContents().find((wc) => wc.getType() === 'webview' && wc.getURL() === url)
      return guest ? guest.executeJavaScript(expression) : null
    }, { url: tab.url, expression })
  }
  const tabOf = (session, tabId) => page.evaluate(async ({ session, tabId }) => (await window.agentkeeper.browser.list(session)).find((tab) => tab.id === tabId), { session, tabId })
  const openTab = (session, url, projectPath = project) => page.evaluate((input) => window.agentkeeper.browser.open(input), { sessionLocalId: session, projectPath, url })
  const text = (session, tabId) => inTab(session, tabId, 'document.body ? document.body.innerText : ""')

  try {
    await freshPage()
    await until('the local runtime', () => page.evaluate(async () => (await window.agentkeeper.runtime.info()).state === 'connected'))
    const remote = await connect({ kind: 'ssh', target: 'lab-alice' })
    const before = await macHits()

    // ── Folder browsing ────────────────────────────────────────────────────
    await page.evaluate((p) => window.agentkeeper.projects.remove(p).catch(() => {}), project)
    await page.getByRole('button', { name: 'New session' }).first().click()
    await page.getByTestId('launch-project').click()
    await page.getByTestId('launch-new-project').click()
    const list = page.getByTestId('remote-folder-list')
    await list.getByRole('button', { name: 'src', exact: true }).waitFor({ timeout: 10_000 })
    assert(!(await list.innerText()).includes('a-file.txt'), 'the list shows a file')
    await shot('folders')
    await list.getByRole('button', { name: 'locked', exact: true }).click()
    await list.getByText('Can', { exact: false }).or(list.getByRole('status')).first().waitFor()
    const denied = await until('the permission error', async () => { const value = await list.innerText(); return /locked/.test(value) && !/dir0|src/.test(value) ? value.trim() : null })
    await page.getByTestId('remote-folder-up').click()
    await list.getByRole('button', { name: 'huge', exact: true }).click()
    await page.getByTestId('remote-folder-truncated').waitFor({ timeout: 10_000 })
    await page.getByTestId('remote-folder-filter').fill('dir02999')
    await until('the filtered folder', async () => (await list.getByRole('button').count()) === 1)
    await page.getByTestId('remote-folder-home').click()
    await list.getByRole('button', { name: 'src', exact: true }).click()
    await list.getByRole('button', { name: 'demo', exact: true }).click()
    await list.getByRole('button', { name: 'sub', exact: true }).waitFor()
    assert.equal(await page.getByTestId('remote-folder-path').inputValue(), project)
    await page.getByTestId('remote-folder-confirm').click()
    await until('the project', () => page.evaluate(async (p) => (await window.agentkeeper.projects.list()).some((x) => x.path === p), project))
    pass('browse-folders', `reached ${project} by clicking; "${denied}"; 3000 folders truncated and found by filter`)

    // ── Project actions ────────────────────────────────────────────────────
    const session = await startSession(project)
    await page.evaluate((id) => { window.location.hash = `#/sessions/${id}` }, session)
    await page.evaluate((p) => window.agentkeeper.projectActions.revokeTrust(p).catch(() => {}), project)
    const run = page.getByRole('button', { name: /^Run Dev/i }).first()
    await run.waitFor({ timeout: 20_000 })
    await run.click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('dev-server.cjs', { exact: false }).first().waitFor({ timeout: 10_000 })
    await shot('trust')
    await dialog.getByRole('button', { name: /trust/i }).last().click()
    const link = page.locator(`a[href="http://localhost:${PORT}"]`).first()
    await link.waitFor({ timeout: 30_000 })
    const title = await link.getAttribute('title')
    assert(title.includes(remote.label), `link title "${title}" does not name the machine`)
    const runs = await page.evaluate((p) => window.agentkeeper.projectActions.listRuns({ worktreePath: p }), project)
    assert.match(runs[0].outputTail, /box ready/)
    pass('project-action', `trust dialog, then ready; "${title}"; log has the server's output`)

    // ── The user's tab ─────────────────────────────────────────────────────
    const url = `http://localhost:${PORT}/`
    // A click on a localhost link in the app, through the link rules.
    await page.evaluate((u) => {
      const anchor = Object.assign(document.createElement('a'), { href: u })
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
    }, url)
    const tab = await until('the tab', () => page.evaluate(async (s) => (await window.agentkeeper.browser.list(s))[0], session))
    await until('the box page', async () => /served by box v1/.test(await text(session, tab.id)))
    const results = await until('the socket', () => inTab(session, tab.id, 'window.results && results.socket && results.absolute && results.otherPort ? results : null'))
    assert.deepEqual(results, { socket: 'box heard ping', absolute: 'api of box', otherPort: 'refused' })
    const shown = await tabOf(session, tab.id)
    assert.equal(shown.url, url)
    assert.equal(shown.machine, remote.label)
    pass('user-tab', `${shown.url} on ${shown.machine}: web socket and absolute URLs reach the box; port ${PORT + 1} refused`)

    ssh('alice', `curl -s localhost:${PORT}/change`)
    await until('hot reload', async () => /served by box v2/.test(await text(session, tab.id)))
    pass('hot-reload', 'a push over the web socket reloaded the page')

    assert.deepEqual((await tabOf(session, tab.id)).blockedPorts, [PORT + 1])
    assert.equal((await page.getByTestId('browser-machine').first().innerText()).trim(), `localhost:${PORT} on ${remote.label}`)
    const banner = page.getByTestId('browser-blocked-port').first()
    await shot('blocked-port')
    await banner.getByRole('button').click()
    await until('the second port', async () => (await inTab(session, tab.id, 'window.results && results.otherPort')) === 'api of box')
    pass('blocked-port', `${PORT + 1} works once the user allows it`)

    await page.evaluate(({ id, u }) => window.agentkeeper.browser.navigate(id, u), { id: tab.id, u: `${url}login` })
    const who = await until('the redirect', async () => { const value = await text(session, tab.id); return /sees cookie/.test(value) ? value : null })
    assert.equal(who, `box sees cookie [user=box] host [localhost:${PORT}]`)
    await page.evaluate(({ id, u }) => window.agentkeeper.browser.navigate(id, u), { id: tab.id, u: `${url}away` })
    await until('the 127.0.0.1 redirect', async () => (await text(session, tab.id)) === `box sees cookie [] host [127.0.0.1:${PORT}]`)
    for (const [typed, sent] of [['0.0.0.0', '0.0.0.0'], ['[::1]', '[::1]'], ['[::ffff:127.0.0.1]', '[::ffff:7f00:1]'], ['app.localhost', 'app.localhost'], ['localhost.', 'localhost.']]) {
      await page.evaluate(({ id, u }) => window.agentkeeper.browser.navigate(id, u), { id: tab.id, u: `http://${typed}:${PORT}/whoami` })
      await until(typed, async () => { const value = await text(session, tab.id); return value.startsWith('box ') && value.endsWith(`host [${sent}:${PORT}]`) })
    }
    pass('cookies-redirects', `${who}; every spelling of localhost reaches the box`)

    // Other sites go through the same gateway, dialed from this computer.
    if (await fetch('https://example.com/').then((r) => r.ok, () => false)) {
      await page.evaluate((id) => window.agentkeeper.browser.navigate(id, 'https://example.com/'), tab.id)
      await until('example.com', async () => { const { title, error } = await tabOf(session, tab.id); return title === 'Example Domain' && !error })
      pass('other-sites', 'https://example.com loads in the remote tab')
    } else console.log('SKIP other-sites — no internet access')

    // ── Agent tools ────────────────────────────────────────────────────────
    agent = await labClient()
    const tool = async (name, args = {}) => (await agent.request('lab.browserTool', [session, name, args])).content.map((block) => block.text ?? '').join('\n')
    const opened = await tool('browser_open', { url: `localhost:${PORT}` })
    assert.match(opened, /box v2/, opened)
    const snapshot = await until('the blocked port in a snapshot', async () => { const value = await tool('browser_snapshot'); return value.includes(`tried localhost:${PORT + 1}`) ? value : null })
    assert.match(snapshot, /served by box/)
    assert.match(await tool('browser_navigate', { url: `http://localhost:${PORT}/whoami` }), /whoami/)
    assert.match(await tool('browser_snapshot'), /box sees cookie \[\]/, "the agent sees the user's cookie")
    pass('agent-tools', 'browser_open, snapshot and navigate reach the box, without the user\'s cookies')

    // ── This computer ──────────────────────────────────────────────────────
    await app.evaluate(({ dialog, shell }) => {
      globalThis.__asked = []
      globalThis.__opened = []
      dialog.showMessageBox = async (_win, options) => { globalThis.__asked.push(options.message); return { response: 1 } }
      shell.openExternal = async (target) => { globalThis.__opened.push(target) }
    })
    await page.evaluate((u) => window.agentkeeper.links.openExternal(u), `${url}api`)
    const { asked, external } = await app.evaluate(() => ({ asked: globalThis.__asked, external: globalThis.__opened }))
    assert.equal(external.length, 1)
    assert.notEqual(new URL(external[0]).port, String(PORT))
    assert.equal(await (await fetch(external[0])).text(), 'api of box')
    assert(asked[0].includes(remote.label), asked[0])
    const forwards = await page.evaluate(() => window.agentkeeper.browser.forwards())
    await page.getByTestId('run-port-menu').first().click()
    await page.getByTestId('run-port-forwarded').waitFor()
    await shot('port-menu')
    await page.getByTestId('run-port-stop').click()
    await until('the listener to close', () => fetch(external[0]).then(() => false, () => true))
    pass('system-browser', `"${asked[0]}" opened ${external[0]}; stopped from the menu (${JSON.stringify(forwards)})`)

    // ── Load and reconnect ─────────────────────────────────────────────────
    const flood = await page.evaluate((port) => window.agentkeeper.browser.forwardPort(port), PORT)
    const readers = Array.from({ length: 4 }, () => new AbortController())
    let received = 0
    for (const [index, reader] of readers.entries()) {
      void fetch(`http://127.0.0.1:${flood.localPort}/flood`, { signal: reader.signal }).then(async (response) => {
        // One of them never reads.
        if (index === 0) return
        for await (const chunk of response.body) received += chunk.length
      }).catch(() => {})
    }
    await sleep(1_000)
    const latencies = []
    for (let i = 0; i < 20; i++) {
      latencies.push(await page.evaluate(async () => { const at = performance.now(); await window.agentkeeper.approvals.list({}); return performance.now() - at }))
    }
    for (const reader of readers) reader.abort()
    const worst = Math.max(...latencies)
    assert(received > 10 * 1024 * 1024, `only ${received} bytes moved`)
    assert(worst < 1_000, `an RPC call took ${worst} ms under load`)
    pass('load', `${Math.round(received / 1024 / 1024)} MB moved while ${latencies.length} RPC calls took at most ${Math.round(worst)} ms`)

    // Ends alice's SSH sessions on the box, as a network drop would.
    agent.close()
    execFileSync('/usr/bin/ssh', ['-F', sshConfig, 'lab-alice', "pkill -f '[a]gentkeeperd-cli.js connect' || true"], { stdio: 'ignore' })
    await until('the drop', () => page.evaluate(async () => (await window.agentkeeper.runtime.info()).state !== 'connected'), 10_000)
    await until('the reconnect', () => page.evaluate(async () => { const info = await window.agentkeeper.runtime.info(); return info.state === 'connected' }), 60_000)
    await page.evaluate(({ id, u }) => window.agentkeeper.browser.navigate(id, u), { id: tab.id, u: url })
    await until('the page after reconnecting', async () => /served by box/.test(await text(session, tab.id)))
    assert.equal(await (await fetch(`http://127.0.0.1:${flood.localPort}/api`)).text(), 'api of box')
    pass('reconnect', 'the tab and the forwarded port work again on the new connection')

    await page.evaluate((s) => { window.location.hash = `#/sessions/${s}` }, session)
    await shot('remote-tab')
    const stop = page.getByRole('button', { name: /^Stop Dev/i }).first()
    await stop.click()
    await until('the server to stop', () => page.evaluate(async (p) => (await window.agentkeeper.projectActions.listRuns({ worktreePath: p })).find((r) => r.actionId === 'dev').status === 'cancelled', project))
    await page.evaluate(({ id }) => window.agentkeeper.browser.command(id, 'reload'), { id: tab.id })
    const failed = await until('the dead page', async () => (await tabOf(session, tab.id)).error)
    pass('stop', `the server stopped; the tab says ${failed} instead of showing this computer's server`)

    assert.equal(await macHits(), before, "a remote session reached this computer's server")
    pass('never-this-computer', `the server on the same port here got ${await macHits() - before} requests`)

    // ── Isolation ──────────────────────────────────────────────────────────
    const remotePartition = (await tabOf(session, tab.id)).partition
    await connect({ kind: 'ssh', target: 'lab-bob' })
    await until('the old tabs to close', async () => (await page.evaluate((s) => window.agentkeeper.browser.list(s), session)).length === 0)
    const server = spawn('/usr/bin/ssh', ['-F', sshConfig, 'lab-alice', `/opt/agentkeeper/node/bin/node ~/dev-server.cjs box ${PORT}`], { stdio: 'ignore' })
    await until('the box server', () => ssh('bob', `curl -s localhost:${PORT}/api || true`))
    const bobTab = await openTab('bob-session', `${url}whoami`, project)
    await until("bob's page", async () => (await text('bob-session', bobTab.id)) === `box sees cookie [] host [localhost:${PORT}]`)
    assert.notEqual(bobTab.partition, remotePartition)
    server.kill()
    pass('isolation', "another runtime has its own cookies for the same project path and address")

    await connect({ kind: 'local' })
    const localTab = await openTab('local-session', `${url}whoami`, project)
    await until('the local page', async () => (await text('local-session', localTab.id)) === `mac sees cookie [] host [localhost:${PORT}]`)
    assert.equal((await tabOf('local-session', localTab.id)).machine, null)
    pass('local-unchanged', 'with the local runtime, localhost is this computer again')
    console.log(`\n${count} checks passed`)
  } catch (error) {
    await shot('failure').catch(() => {})
    throw error
  } finally {
    agent?.close()
    mac.kill()
    await app.close().catch(() => {})
    fs.rmSync(profile, { recursive: true, force: true })
    try { ssh('alice', `chmod 700 ~/locked; rm -rf ~/huge ~/locked ${project}/.agentkeeper ${project}/sub; pkill -f dev-server.cjs || true`) } catch { /* lab gone */ }
  }
}

main().catch((error) => { console.error('FAIL', error); process.exit(1) })
