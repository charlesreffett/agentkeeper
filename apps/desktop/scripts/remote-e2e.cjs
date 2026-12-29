require('./background.cjs')
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { execFileSync, spawn, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { WebSocket } = require('ws')
const { newDeviceKey, pair } = require('./device-client.cjs')
// Run after pnpm build from apps/desktop. --live also connects the installed
// claude and codex CLIs with the commands the app shows, and starts a real session through the control tools.
// --shots=<dir> keeps screenshots of the settings page.
const live = process.argv.includes('--live')
const shots = process.argv.find((a) => a.startsWith('--shots='))?.slice(8)
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-remote-'))
// Harnesses file transcripts under the real path, and macOS links /var to /private/var.
const repo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'agentkeeper-remote-repo-'))
execFileSync('git', ['-C', repo, 'init', '-q', '-b', 'main'])
const legacySecret = crypto.randomBytes(32).toString('hex')
const KEYCHAIN = ['-s', 'orchestral-ai', '-a', 'remote-tls-identity']
const hadIdentity = process.platform !== 'darwin' || spawnSync('security', ['find-generic-password', ...KEYCHAIN]).status === 0

const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
})
function request(url, { headers = {}, method = 'GET', body, pin } = {}) {
  return new Promise((resolve, reject) => {
    const secure = url.startsWith('https')
    const req = (secure ? https : http).request(url, { method, headers, agent: false, ...(secure ? { rejectUnauthorized: false } : {}) }, (res) => {
      if (pin) assert.equal(res.socket.getPeerCertificate().fingerprint256.replaceAll(':', '').toLowerCase(), pin)
      let text = ''
      res.on('data', (d) => { text += d }).on('end', () => resolve({ status: res.statusCode, text }))
    })
    req.on('error', reject)
    req.end(body)
  })
}
const bearer = (secret) => ({ Authorization: `Bearer ${secret}` })
const endpoint = (port, extra = {}) => ({ enabled: true, port, mode: 'loopback', lanAddress: '', tls: { kind: 'none' }, trustedProxies: [], allowedHosts: [], ...extra })


/** Runs the setup commands the app shows, in throwaway CLI homes, and checks both CLIs connect. */
async function checkCliSetup(url, secret, certificatePath) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-remote-cli-'))
  const env = { ...process.env, CLAUDE_CONFIG_DIR: home, CODEX_HOME: home }
  const trust = (name) => (certificatePath ? `export ${name}='${certificatePath}'; ` : '')
  const sh = (command) => {
    const { stdout, stderr } = spawnSync('sh', ['-c', command], { cwd: home, env, encoding: 'utf8', timeout: 60000, input: '' })
    return stdout + stderr
  }
  sh(`claude mcp add --transport http agentkeeper ${url} --header "Authorization: Bearer ${secret}"`)
  const claude = sh(`${trust('NODE_EXTRA_CA_CERTS')}claude mcp list`)
  assert.match(claude, /agentkeeper.*Connected/, claude)
  sh(`codex mcp add agentkeeper --url ${url} --bearer-token-env-var AGENTKEEPER_TOKEN`)
  // The app server reports a server's tools without spending a model turn.
  const codex = spawn('codex', ['app-server'], { cwd: home, env: { ...env, AGENTKEEPER_TOKEN: secret, ...(certificatePath ? { CODEX_CA_CERTIFICATE: certificatePath } : {}) } })
  try {
    const tools = await new Promise((resolve, reject) => {
      let buffer = ''
      const write = (message) => codex.stdin.write(`${JSON.stringify(message)}\n`)
      const timer = setTimeout(() => reject(new Error('codex app-server timed out')), 60000)
      codex.stdout.on('data', (chunk) => {
        buffer += chunk
        const lines = buffer.split('\n')
        buffer = lines.pop()
        for (const line of lines) {
          const message = JSON.parse(line)
          if (message.id === 1) { write({ method: 'initialized' }); write({ id: 2, method: 'mcpServerStatus/list', params: {} }) }
          if (message.id === 2) { clearTimeout(timer); resolve(JSON.stringify(message)) }
        }
      })
      write({ id: 1, method: 'initialize', params: { clientInfo: { name: 'e2e', version: '1' } } })
    })
    assert.match(tools, /list_projects/, tools)
  } finally {
    codex.kill()
    fs.rmSync(home, { recursive: true, force: true })
  }
}

;(async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
  const [mobilePort, mcpPort] = [await freePort(), await freePort()]
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ mobileServer: { enabled: true, port: mobilePort, secretKey: legacySecret } }))
  const env = { ...process.env, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: '0' }
  // Set when run inside a dev AgentKeeper; it would load that checkout's renderer.
  delete env.ELECTRON_RENDERER_URL
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'], env })
  const clients = []
  try {
    const window = await app.firstWindow()
    window.setDefaultTimeout(30000)
    const errors = []
    window.on('pageerror', (error) => errors.push(error.message))
    await window.waitForFunction(() => !!window.agentkeeper && document.querySelector('#app')?.__vue_app__)
    const remote = (method, ...args) => window.evaluate(({ method, args }) => window.agentkeeper.remote[method]('local', ...args), { method, args })
    const connect = async (secret, headers = {}) => {
      const client = new Client({ name: 'e2e', version: '1' })
      await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { ...bearer(secret), ...headers } } }))
      clients.push(client)
      return client
    }
    const call = async (client, name, args = {}) => {
      const result = await client.callTool({ name, arguments: args })
      const text = result.content[0].text
      assert.ok(!result.isError, `${name}: ${text}`)
      return text === undefined ? result.content[0] : JSON.parse(text)
    }
    const refused = async (client, name, args = {}) => {
      const result = await client.callTool({ name, arguments: args })
      assert.equal(result.isError, true, `${name} must be refused`)
      return result.content[0].text
    }

    // Phones paired before tokens existed keep working.
    const mobile = `http://127.0.0.1:${mobilePort}`
    assert.equal((await request(`${mobile}/api/health`, { headers: bearer(legacySecret) })).status, 200)
    assert.equal((await request(`${mobile}/api/health`, { headers: bearer('wrong') })).status, 401)
    for (const route of ['/api/sessions', '/api/new-session/options', '/api/usage/summary?rangeDays=7&groupBy=model', '/api/settings', '/api/approvals', '/api/harness-updates'])
      assert.equal((await request(mobile + route, { headers: bearer(legacySecret) })).status, 200, route)
    assert.ok(!fs.readFileSync(path.join(profile, 'settings.json'), 'utf8').includes(legacySecret))
    const socket = new WebSocket(`ws://127.0.0.1:${mobilePort}/ws`, { headers: bearer(legacySecret) })
    const pushed = new Promise((resolve, reject) => { socket.on('message', (d) => resolve(JSON.parse(String(d)))); socket.on('error', reject) })
    await new Promise((resolve) => socket.once('open', resolve))
    socket.send(JSON.stringify({ type: 'subscribe', sessionId: '__harness_updates__' }))
    assert.equal((await pushed).type, 'harness-updates')
    await new Promise((resolve) => {
      const raw = require('node:http').request({ host: '127.0.0.1', port: mobilePort, path: '//', headers: { Connection: 'Upgrade', Upgrade: 'websocket' } })
      raw.on('error', resolve)
      raw.end()
    })
    assert.equal((await fetch(`http://127.0.0.1:${mobilePort}/api/health`)).status, 401, 'a malformed upgrade must not crash the app')
    console.log('mobile: migrated secret, routes, and WebSocket passed')

    assert.equal((await remote('configure', 'mcp', endpoint(mcpPort))).mcp.state, 'needs-token')
    const tokens = {}
    for (const scope of ['read', 'control', 'debug']) tokens[scope] = await remote('issueToken', { name: `${scope} e2e`, client: 'mcp', scopes: [scope] })
    const mcpUrl = (await remote('getState')).mcp.urls[0]
    assert.equal(mcpUrl, `http://127.0.0.1:${mcpPort}/mcp`)

    const initialize = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } })
    const post = (headers) => request(mcpUrl, { method: 'POST', body: initialize, headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...bearer(tokens.debug.secret), ...headers } })
    assert.equal((await post({ Host: `evil.example:${mcpPort}` })).status, 421)
    assert.equal((await post({ Origin: 'https://evil.example' })).status, 403)
    assert.equal((await post({ Authorization: 'Bearer nope' })).status, 401)
    assert.equal((await post({ Authorization: `Bearer ${legacySecret}` })).status, 401)
    assert.equal((await post({})).status, 200)
    console.log('mcp: foreign Host, foreign Origin, and wrong tokens refused')

    await window.evaluate((repo) => window.agentkeeper.projects.add(repo), `local~${repo}`).catch(() => {})
    const read = await connect(tokens.read.secret)
    await call(read, 'list_projects')
    await call(read, 'list_sessions')
    await call(read, 'get_usage')
    await call(read, 'list_plans')
    await refused(read, 'start_session', { project: repo, prompt: 'x' })
    const debug = await connect(tokens.debug.secret)
    assert.ok((await call(debug, 'get_logs', { limit: 5 })).length > 0)
    assert.ok((await call(debug, 'get_harness_diagnostics')).length >= 3)
    assert.ok((await call(debug, 'db_query', { sql: 'SELECT name FROM sqlite_master' })).rows.length > 10)
    await refused(debug, 'db_query', { sql: 'DELETE FROM sessions' })
    await refused(debug, 'db_query', { sql: 'SELECT * FROM remote_tokens' })
    const started = Date.now()
    assert.match(await refused(debug, 'db_query', { sql: 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT count(*) FROM n' }), /exceeded/)
    assert.ok(Date.now() - started < 8000)
    const state = await call(debug, 'get_app_state')
    assert.ok(state.version && !('mobileServer' in state.settings))
    assert.equal((await call(debug, 'screenshot_window')).mimeType, 'image/png')
    const forwarded = await connect(tokens.debug.secret, { 'X-Forwarded-For': '203.0.113.9' })
    for (const name of ['get_logs', 'get_harness_diagnostics', 'get_app_state', 'screenshot_window']) assert.match(await refused(forwarded, name), /loopback/)
    const control = await connect(tokens.control.secret)
    await refused(control, 'start_session', { project: '/not/registered', prompt: 'x' })
    await refused(control, 'stop_session', { sessionId: 'nope' })
    console.log('mcp: read, control, and debug scopes passed')

    if (live) {
      const projects = await call(read, 'list_projects')
      const project = projects.find((p) => p.path === repo)
      assert.ok(project, 'test repository is registered')
      const { sessionId } = await call(control, 'start_session', { project: project.path, prompt: 'Reply with exactly: remote-ok', harness: 'claude-code' })
      const until = async (check) => {
        for (const end = Date.now() + 60000; Date.now() < end; await new Promise((r) => setTimeout(r, 1000))) if (await check()) return
        throw new Error(`timed out: ${JSON.stringify({ status: await call(read, 'get_session_status', { sessionId }), transcript: await call(read, 'read_session', { sessionId }), logs: await call(debug, 'get_logs', { level: 'warn', limit: 20 }) }, null, 1)}`)
      }
      const transcript = async () => JSON.stringify((await call(read, 'read_session', { sessionId })).entries.filter((e) => e.role === 'assistant'))
      await until(async () => (await transcript()).includes('remote-ok'))
      await call(control, 'send_to_session', { sessionId, text: 'Reply with exactly: second-ok' })
      await until(async () => (await transcript()).includes('second-ok'))
      console.log('live: session started, read, and messaged over MCP')
      await call(control, 'stop_session', { sessionId })

      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-remote-cli-'))
      const config = path.join(home, 'mcp.json')
      fs.writeFileSync(config, JSON.stringify({ mcpServers: { agentkeeper: { type: 'http', url: mcpUrl, headers: bearer(tokens.read.secret) } } }))
      const claude = spawnSync('claude', ['-p', 'Call the agentkeeper list_projects tool and print the project paths it returned.', '--mcp-config', config, '--strict-mcp-config', '--allowedTools', 'mcp__agentkeeper__list_projects'], { cwd: home, encoding: 'utf8', timeout: 180000, input: '' })
      assert.ok(claude.stdout.includes(path.basename(repo)), `claude: ${claude.stdout}${claude.stderr}`)
      console.log('live: claude CLI called a tool')
      await checkCliSetup(mcpUrl, tokens.read.secret, null)
      console.log('live: claude and codex connect with the HTTP setup commands')
      fs.rmSync(home, { recursive: true, force: true })
    }

    // Revoking cuts off an open MCP session and an open phone socket at once.
    await remote('revokeToken', tokens.read.token.id)
    await assert.rejects(read.listTools())
    assert.equal((await post(bearer(tokens.read.secret))).status, 401)
    const closed = new Promise((resolve) => socket.once('close', resolve))
    const phone = await remote('issueToken', { name: 'TLS phone', client: 'mobile', scopes: ['read'] })
    const legacy = (await remote('listTokens')).find((t) => t.client === 'mobile' && t.id !== phone.token.id)
    await remote('revokeToken', legacy.id)
    await closed
    assert.equal((await request(`${mobile}/api/health`, { headers: bearer(legacySecret) })).status, 401)
    console.log('revocation: MCP session, WebSocket, and later requests refused')

    const tls = (await remote('configure', 'mobile', endpoint(mobilePort, { mode: 'lan', tls: { kind: 'self-signed' } }))).mobile
    assert.equal(tls.state, 'running', tls.error)
    for (const url of tls.urls) assert.equal((await request(`${url}/api/health`, { headers: bearer(phone.secret), pin: tls.fingerprint })).status, 200, url)
    assert.equal((await request(`${tls.urls[0]}/api/sessions`, { method: 'POST', headers: bearer(phone.secret), body: '{}' })).status, 403)
    const insecure = (await remote('configure', 'mcp', endpoint(mcpPort, { mode: 'lan' }))).mcp
    assert.equal(insecure.state, 'error')
    const lanMcp = (await remote('configure', 'mcp', endpoint(mcpPort, { mode: 'lan', tls: { kind: 'self-signed' } }))).mcp
    assert.equal(lanMcp.state, 'running', lanMcp.error)
    const { certificatePath } = await remote('getState')
    const script = `
      import { Client } from '@modelcontextprotocol/sdk/client/index.js'
      import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
      const client = new Client({ name: 'tls', version: '1' })
      await client.connect(new StreamableHTTPClientTransport(new URL(process.argv[1]), { requestInit: { headers: { Authorization: 'Bearer ' + process.argv[2] } } }))
      console.log((await client.callTool({ name: 'get_app_state', arguments: {} })).content[0].text)
      process.exit(0)`
    const trusted = spawnSync('node', ['--input-type=module', '-e', script, lanMcp.urls[0], tokens.debug.secret], { encoding: 'utf8', env: { ...process.env, NODE_EXTRA_CA_CERTS: certificatePath } })
    assert.match(trusted.stdout, /loopback/, trusted.stderr)
    if (live) {
      await checkCliSetup(lanMcp.urls[0], (await remote('issueToken', { name: 'TLS CLI', client: 'mcp', scopes: ['read'] })).secret, certificatePath)
      console.log('live: claude and codex connect over self-signed TLS')
    }
    console.log('TLS: pinned phone, trusted MCP client, LAN debug refusal, and plain-HTTP LAN refusal passed')

    // The keychain is shared with the installed app, whose paired phones pin
    // this certificate.
    if (hadIdentity) console.log('TLS: certificate replacement skipped, this computer may already use one')
    else {
      const replaced = (await remote('regenerateCertificate')).mobile
      assert.equal(replaced.state, 'running')
      assert.notEqual(replaced.fingerprint, tls.fingerprint)
    }

    await remote('configure', 'mcp', endpoint(mcpPort))
    await window.evaluate(() => { location.hash = '#/settings/remote' })
    await window.getByRole('heading', { name: 'MCP endpoint' }).waitFor()
    await window.getByText('Connect an agent').click()
    await window.getByRole('button', { name: 'Create token' }).click()
    await window.getByText('claude mcp add --transport http').waitFor()
    if (shots) await window.screenshot({ path: path.join(shots, 'remote-mcp.png') })
    await window.getByText('Pair a phone', { exact: true }).click()
    await window.getByRole('button', { name: 'Show pairing code' }).click()
    const qr = window.getByRole('img', { name: 'Pairing code' })
    await qr.scrollIntoViewIfNeeded()
    if (shots) {
      await window.screenshot({ path: path.join(shots, 'remote-mobile.png') })
      await qr.screenshot({ path: path.join(shots, 'qr.png') })
      await window.getByRole('heading', { name: 'Recent activity' }).scrollIntoViewIfNeeded()
      await window.screenshot({ path: path.join(shots, 'remote-activity.png') })
    }
    // Paired from the page itself, then revoked there.
    await window.getByText('Pair a device with its own key').click()
    await window.getByText(/^This device will act as .+@/).waitFor()
    await window.getByRole('button', { name: 'Create one-time code' }).click()
    await window.getByRole('img', { name: 'One-time device code' }).waitFor()
    if (shots) await window.screenshot({ path: path.join(shots, 'device-code.png') })
    const link = await window.evaluate(() => [...document.querySelectorAll('*')].map((e) => e.value ?? (e.children.length ? '' : e.textContent)).find((s) => typeof s === 'string' && s.trim().startsWith('agentkeeper://pair?v=2')))
    assert.ok(link, 'the page shows the pairing link')
    const device = await pair(link.trim(), newDeviceKey(), 'E2E device')
    assert.deepEqual([device.welcome.device.scopes, device.welcome.device.maxAccess], [['read', 'control'], 'ask'])
    await window.getByText('Paired E2E device.').waitFor()
    await window.getByRole('button', { name: 'Revoke E2E device' }).click()
    if (shots) await window.screenshot({ path: path.join(shots, 'device-list.png') })
    await window.getByRole('button', { name: 'Revoke', exact: true }).first().click()
    assert.equal(await device.closed, 4403)
    assert.deepEqual(errors, [])
    console.log('settings page: token, phone, and device pairing flows passed')
  } finally {
    await Promise.all(clients.map((c) => c.close().catch(() => {})))
    await app.close()
    if (!hadIdentity) spawnSync('security', ['delete-generic-password', ...KEYCHAIN])
    fs.rmSync(profile, { recursive: true, force: true })
    fs.rmSync(repo, { recursive: true, force: true })
  }
})().catch((error) => { console.error(error); process.exitCode = 1 })
