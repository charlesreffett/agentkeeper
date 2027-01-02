require('./background.cjs')
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const { execFile, execFileSync, spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const path = require('node:path')
const { promisify } = require('node:util')
// Run after pnpm build from apps/desktop. Adds a headless runtime to the app with a link for another computer, checks
// that HTTPS then does what SSH does, and that revoking ends it. Throwaway folders, no login, no SSH, mock keychain.
// --shots=<dir> keeps screenshots.
const shots = process.argv.find((a) => a.startsWith('--shots='))?.slice(8)
if (shots) fs.mkdirSync(shots, { recursive: true })
const desktop = path.resolve(__dirname, '..')
const electron = require('electron')
const cliScript = path.join(desktop, 'out/main/agentkeeperd-cli.js')
// Short, because sockets live in here and socket paths are limited to 104 bytes.
const root = fs.realpathSync(fs.mkdtempSync('/tmp/ak-link-'))
const at = (...parts) => path.join(root, ...parts)
for (const name of ['app', 'box', 'home', 'app-one', 'box-one', 'box-code']) fs.mkdirSync(at(name))
for (const name of ['app-one', 'box-one']) execFileSync('git', ['-C', at(name), 'init', '-q', '-b', 'main'])

const base = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AGENTKEEPER|ELECTRON|XDG|npm)_/.test(k))),
  AGENTKEEPER_STUB_HARNESS: '1', AGENTKEEPER_SECRETS_BACKEND: 'file',
}
// The box clones from a repository in this folder; its ssh runs the command it was given instead of connecting.
const git = (cwd, ...args) => execFileSync('git', ['-C', at(cwd), '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { encoding: 'utf8' }).trim()
git('.', 'init', '-q', '--bare', '-b', 'main', 'demo.git')
git('.', 'clone', '-q', 'demo.git', 'demo')
fs.writeFileSync(at('demo/tracked.txt'), 'pushed')
git('demo', 'add', '.')
git('demo', 'commit', '-q', '-m', 'pushed')
git('demo', 'push', '-q', 'origin', 'HEAD:main')
git('demo', 'remote', 'set-url', 'origin', 'git@git.invalid:demo.git')
git('demo', 'commit', '-q', '--allow-empty', '-m', 'not pushed')
for (const [name, text] of [['tracked.txt', 'edited'], ['notes.txt', 'new'], ['.env', 'TOKEN=x']]) fs.writeFileSync(at('demo', name), text)
fs.writeFileSync(at('ssh'), `#!/bin/sh\ncd '${root}'\nfor last; do :; done\neval "$last"\n`, { mode: 0o755 })
const boxEnv = { ...base, GIT_SSH_COMMAND: at('ssh'), GIT_SSH_VARIANT: 'ssh', HOME: at('home'), AGENTKEEPER_DATA_DIR: at('box'), ELECTRON_RUN_AS_NODE: '1' }
const cli = async (...args) => (await promisify(execFile)(electron, [cliScript, ...args], { env: boxEnv, timeout: 30_000 })).stdout
const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
})
async function until(check, what, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    const value = await check()
    if (value) return value
  }
  throw new Error(`timed out waiting for ${what}`)
}

;(async () => {
  const settings = { harnessUpdateChecks: false, sessionOrchestrationEnabled: true, locale: 'en' }
  fs.writeFileSync(at('app/settings.json'), JSON.stringify(settings))
  fs.writeFileSync(at('box/settings.json'), JSON.stringify({ ...settings, mobileServer: { enabled: false, port: await freePort(), mode: 'loopback', tls: { kind: 'self-signed' } } }))
  const daemon = spawn(electron, [cliScript, 'run'], { env: boxEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  for (const stream of [daemon.stdout, daemon.stderr]) stream.on('data', (d) => { log += d })
  const exited = new Promise((resolve) => daemon.once('exit', resolve))
  const site = http.createServer((_req, res) => res.end('from the box'))
  let app
  const pass = (name) => console.log(`PASS ${name}`)
  try {
    await until(() => log.includes('agentkeeperd:ready'), 'the runtime')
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
    const id = (testid) => page.getByTestId(testid)
    const shot = async (name) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: path.join(shots, `${name}.png`) }) } }
    await page.waitForFunction(() => !!window.agentkeeper)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.evaluate(() => { location.hash = '#/settings/machines' })

    await id('runtime-add').click()
    assert.equal(await id('runtime-save').isDisabled(), true)
    await shot('empty')
    await id('runtime-link').fill('agentkeeper://pair?v=2&url=https://10.0.0.1')
    await page.getByText('This is not a complete pairing link').waitFor()
    assert.equal(await id('runtime-save').isDisabled(), true)
    const phoneLink = JSON.parse(await cli('pair', '--json', '--enable', '--scopes', 'admin')).link
    await id('runtime-link').fill(phoneLink)
    assert.match(await id('runtime-link-preview').innerText(), /limited access/)
    await shot('limited')
    await id('runtime-method-ssh').click()
    await id('runtime-target').waitFor()
    assert.equal(await id('runtime-link').count(), 0)
    await shot('ssh')
    await id('runtime-method-link').click()
    const { link } = JSON.parse(await cli('pair', '--json', '--enable', '--computer'))
    await id('runtime-link').fill(link)
    assert.match(await id('runtime-link-preview').innerText(), /full control of that account/)
    await shot('full')
    pass('one field says what each link gives before it is used')

    await id('runtime-name').fill('box')
    await id('runtime-save').click()
    await id('runtime-form').waitFor({ state: 'detached' })
    const box = await until(() => page.evaluate(async () => (await window.agentkeeper.runtime.list()).find((r) => r.label === 'box' && r.state === 'connected')), 'the connection')
    assert.deepEqual([box.kind, box.limited, box.outdated], ['https', undefined, undefined])
    pass('connected over HTTPS as a full runtime, without SSH')

    for (const [runtime, project] of [['local', 'app-one'], [box.id, 'box-one']]) await page.evaluate((ref) => window.agentkeeper.projects.add(ref), `${runtime}~${at(project)}`)
    await page.reload()
    await page.locator(`[data-testid=runtime-row][data-runtime-id="local"]`).getByTestId('runtime-link').click()
    await id('runtime-link-target').filter({ hasText: 'box' }).click()
    await id('runtime-link-save').click()
    await page.locator('[data-testid=runtime-edge][aria-label="This computer → box: Read-only"]').waitFor({ timeout: 30_000 })
    await shot('delegating')
    pass('delegation set up over HTTPS')

    await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve))
    const forwarded = await page.evaluate(([runtimeId, port]) => window.agentkeeper.browser.forwardPort(runtimeId, port), [box.id, site.address().port])
    assert.equal(await (await fetch(`http://127.0.0.1:${forwarded.localPort}`)).text(), 'from the box')
    assert.ok(Array.isArray(await page.evaluate((runtimeId) => window.agentkeeper.plugins.list(runtimeId), box.id)))
    pass('port forwarding and plugins over HTTPS')

    fs.mkdirSync(at('box-one/.agentkeeper/workflows'), { recursive: true })
    fs.writeFileSync(at('box-one/.agentkeeper/workflows/nightly.md'), "---\nname: Nightly\ntriggers:\n  - schedule: '0 3 * * *'\n    tz: UTC\nsteps:\n  - id: done\n    type: wait\n    with: {until: '2020-01-01T00:00:00Z'}\n---\n")
    const approvals = await page.evaluate(async (ref) => {
      const { workflows } = window.agentkeeper
      const { hash, scope } = (await workflows.inspect(ref)).definitions.find((file) => file.id === 'nightly')
      await workflows.configure(ref, 'nightly', { hash, scope, inputs: {}, parentSessionId: `${ref.split('~')[0]}~${crypto.randomUUID()}` })
      const on = (await workflows.inspect(ref)).approvals
      await workflows.configure(ref, 'nightly', null)
      return [on, (await workflows.inspect(ref)).approvals]
    }, `${box.id}~${at('box-one')}`)
    assert.deepEqual(approvals.map((list) => list.map((entry) => [entry.id, entry.active])), [[['nightly', true]], []])
    pass('workflow schedules turned on and off over HTTPS')

    const demo = `local~${at('demo')}`
    await page.evaluate((ref) => window.agentkeeper.projects.add(ref), demo)
    await page.reload()
    await id('runtime-row').first().waitFor()
    const session = await page.evaluate((projectPath) => window.agentkeeper.sessions.start({ projectPath, initialPrompt: 'Finish the demo', harnessId: 'stub', model: 'stub' }), demo)
    await page.evaluate((ref) => { location.hash = `#/sessions/${encodeURIComponent(ref)}` }, session)
    await id('session-actions').click()
    await id('continue-on-runtime').filter({ hasText: 'clone first' }).click()
    assert.equal(await id('clone-url').inputValue(), 'git@git.invalid:demo.git')
    await until(async () => await id('clone-parent').inputValue() === root, 'the suggested folder')
    await id('clone-url').fill('git@git.invalid:other.git')
    await page.getByText('not the repository this chat uses').waitFor()
    await id('clone-url').fill('git@git.invalid:demo.git')
    await page.getByTestId('continue-on').getByRole('button', { name: 'Browse' }).click()
    await id('remote-folder-dialog').waitFor()
    await page.keyboard.press('Escape')
    await id('remote-folder-dialog').waitFor({ state: 'detached' })
    await id('clone-parent').fill(at('box-code'))
    await shot('clone')
    await id('clone-start').click()
    await id('continue-preview').click()
    await id('continue-new-files').waitFor()
    const boxes = id('continue-new-files').locator('label')
    assert.deepEqual(await Promise.all((await boxes.all()).map(async (row) => [(await row.innerText()).split(' ')[0], await row.locator('input').isChecked()])), [['.env', false], ['notes.txt', true]])
    await shot('continue')
    await id('continue-open').click()
    await id('continue-on').waitFor({ state: 'detached' })
    const [copy] = (await promisify(execFile)('git', ['-C', at('box-code/demo'), 'worktree', 'list', '--porcelain'])).stdout.split('\n').filter((line) => line.startsWith('worktree ')).slice(1).map((line) => line.slice(9))
    assert.deepEqual(['tracked.txt', 'notes.txt'].map((name) => fs.readFileSync(path.join(copy, name), 'utf8')), ['edited', 'new'])
    assert.equal(fs.existsSync(path.join(copy, '.env')), false)
    assert.equal(execFileSync('git', ['-C', copy, 'log', '-1', '--format=%s'], { encoding: 'utf8' }).trim(), 'not pushed')
    assert.equal(fs.readFileSync(at('box-code/demo/tracked.txt'), 'utf8'), 'pushed')
    pass('a chat continues on a runtime that did not have the project, with its unpushed work')

    fs.mkdirSync(at('box-cli'))
    const added = JSON.parse(await cli('project', 'add', 'git@git.invalid:demo.git', '--into', at('box-cli'), '--json'))
    assert.equal(added.path, at('box-cli/demo'))
    await assert.rejects(cli('project', 'add', 'git@git.invalid:nowhere.git', '--into', at('box-cli')), /Could not clone/)
    assert.deepEqual(fs.readdirSync(at('box-cli')), ['demo'])
    const open = async (target) => {
      await id('launch-project').click()
      await id(target).click()
    }
    await page.getByRole('button', { name: 'New session', exact: true }).first().click()
    await id('launch-run-on').click()
    await page.locator('[data-run-on]:not([data-run-on="local"])').click()
    await open('launch-clone-project')
    await id('clone-project').getByText('cloned to box').waitFor()
    await until(async () => await id('clone-parent').inputValue(), 'a suggested folder')
    fs.mkdirSync(at('box-ui'))
    await id('clone-parent').fill(at('box-ui'))
    await id('clone-url').fill('git@git.invalid:nowhere.git')
    await id('clone-start').click()
    await id('clone-error').waitFor()
    await id('clone-url').fill('git@git.invalid:demo.git')
    assert.equal(await id('clone-destination').innerText(), at('box-ui/demo'))
    await shot('clone-project')
    await id('clone-start').click()
    await id('clone-project').waitFor({ state: 'detached' })
    assert.equal(fs.readFileSync(at('box-ui/demo/tracked.txt'), 'utf8'), 'pushed')
    await open('launch-manage-projects')
    await page.getByText(at('box-ui/demo'), { exact: true }).first().waitFor()
    // Added on the other computer's command line, without a reload here.
    await page.getByText(at('box-cli/demo'), { exact: true }).first().waitFor()
    await id('project-clone').click()
    await id('clone-form').waitFor()
    await shot('manage-projects')
    await page.keyboard.press('Escape')
    await id('clone-form').waitFor({ state: 'detached' })
    pass('repositories are cloned and added from the composer and the command line')

    const planned = await page.evaluate(async ([runtimeId, suffix]) => {
      const api = window.agentkeeper
      const ref = (await api.projects.list(runtimeId)).find((project) => project.path.endsWith(suffix)).path
      await api.plans.create(ref, { title: 'Ship it', status: 'planned', steps: [], estimatedMinutes: 0 })
      await api.projects.rename(ref, 'planned demo', false)
      return ref
    }, [box.id, '/box-ui/demo'])
    await page.reload()
    const row = page.locator('[data-project-drag-label]', { hasText: 'planned demo' })
    await row.hover()
    await page.getByRole('button', { name: 'Actions for planned demo' }).click()
    await page.getByRole('menuitem', { name: /Remove local project/ }).click()
    await id('project-losses').filter({ hasText: 'This also deletes: 1 plan.' }).waitFor()
    await shot('remove-project')
    await page.getByRole('button', { name: 'Cancel' }).click()
    assert.equal((await page.evaluate((ref) => window.agentkeeper.plans.list(ref), planned)).length, 1)
    pass('removing a project says which plans go with it')
    await page.evaluate(() => { location.hash = '#/settings/machines' })

    await page.locator(`[data-testid=runtime-row][data-runtime-id="${box.id}"]`).getByTestId('runtime-label').click()
    await id('runtime-tab-sharing').click()
    await page.getByText('Computer ·').waitFor()
    assert.equal(await id('computer-link').count(), 0, 'a paired computer was offered to pair another')
    await page.locator('[data-testid=runtime-row][data-runtime-id="local"]').getByTestId('runtime-label').click()
    await id('computer-link').waitFor()
    await shot('sharing')
    pass('only the owner is offered links for another computer')

    const [device] = JSON.parse(await cli('devices', '--json')).filter((d) => d.scopes.includes('owner'))
    await cli('devices', 'revoke', device.id)
    await until(() => page.evaluate(async (runtimeId) => (await window.agentkeeper.runtime.list()).find((r) => r.id === runtimeId)?.failure === 'auth', box.id), 'the revocation')
    await page.locator(`[data-testid=runtime-row][data-runtime-id="${box.id}"]`).getByTestId('runtime-label').click()
    assert.match(await id('runtime-connection-failure').innerText(), /no longer accepts/)
    assert.equal(await id('runtime-problem').getAttribute('data-step'), 'sign-in')
    await shot('revoked')
    await assert.rejects(fetch(`http://127.0.0.1:${forwarded.localPort}`))
    pass('revoking ends the connection and its forwarded ports')

    daemon.kill('SIGTERM')
    await exited
    await id('runtime-retry').click()
    await page.locator('[data-testid=runtime-problem][data-step=reach]').waitFor()
    assert.match(await id('runtime-problem-hint').innerText(), /Nothing answered/)
    await shot('unreachable')
    pass('a failed connection names the step it stopped at')
    assert.deepEqual(problems, [])
  } catch (error) {
    if (shots) await app?.windows()[0]?.screenshot({ path: path.join(shots, 'failed.png') }).catch(() => {})
    console.error(log.slice(-3_000))
    throw error
  } finally {
    await app?.close().catch(() => {})
    site.close()
    daemon.kill('SIGTERM')
    await exited
    // Harness CLIs the runtime started can still write to their home for a moment.
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
})().catch((error) => { console.error(error); process.exitCode = 1 })
