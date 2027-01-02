require('./background.cjs')
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
// Run after pnpm build from apps/desktop. Connects one window to three headless runtimes in throwaway folders, through
// a stand-in for ssh that runs commands on this computer, and manages real delegation links between all four.
// --shots=<dir> keeps screenshots.
const shots = process.argv.find((a) => a.startsWith('--shots='))?.slice(8)
if (shots) fs.mkdirSync(shots, { recursive: true })
const desktop = path.resolve(__dirname, '..')
const electron = require('electron')
const cli = path.join(desktop, 'out/main/agentkeeperd-cli.js')
// Short, because sockets live in here and socket paths are limited to 104 bytes.
const root = fs.realpathSync(fs.mkdtempSync('/tmp/ak-map-'))
const at = (...parts) => path.join(root, ...parts)
const HOSTS = ['vm', 'gpu', 'mini']
const settings = (extra) => JSON.stringify({ harnessUpdateChecks: false, sessionOrchestrationEnabled: true, locale: 'en', ...extra })

fs.mkdirSync(at('bin'))
for (const name of ['app', ...HOSTS]) {
  fs.mkdirSync(at(name))
  fs.writeFileSync(at(name, 'settings.json'), settings())
  for (const project of ['one', 'two']) {
    fs.mkdirSync(at(`${name}-${project}`))
    execFileSync('git', ['-C', at(`${name}-${project}`), 'init', '-q', '-b', 'main'])
  }
}
fs.mkdirSync(at('home'))
fs.writeFileSync(at('bin/agentkeeperd'), `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec '${electron}' '${cli}' "$@"\n`, { mode: 0o755 })
fs.writeFileSync(at('bin/ssh'), `#!/bin/sh
while [ "$1" != -- ]; do shift; done
host=$2; shift 2
[ -d '${root}'/$host ] && [ ! -e '${root}'/cut-$host ] || exit 255
export AGENTKEEPER_DATA_DIR='${root}'/$host HOME='${root}'/home
exec /bin/sh -c "$*"
`, { mode: 0o755 })

const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AGENTKEEPER|ELECTRON|XDG|npm)_/.test(k))),
  PATH: `${at('bin')}:${process.env.PATH}`, AGENTKEEPER_BACKGROUND: '1', AGENTKEEPER_USER_DATA_DIR: at('app'),
  AGENTKEEPER_DEBUG_PORT: '0', AGENTKEEPER_STUB_HARNESS: '1', AGENTKEEPER_SECRETS_BACKEND: 'file',
}

async function until(check, what, ms = 20_000) {
  let last
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    last = await check()
    if (last) return last
  }
  throw new Error(`timed out waiting for ${what}`)
}

;(async () => {
  const app = await _electron.launch({
    executablePath: electron, env, timeout: 60_000,
    args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', desktop],
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(15_000)
  const problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('dialog', (dialog) => void dialog.accept())
  const shot = async (name) => {
    if (!shots) return
    await page.waitForTimeout(250) // Let highlight transitions finish.
    await page.screenshot({ path: path.join(shots, `${name}.png`) })
  }
  const pass = (name) => console.log(`PASS ${name}`)
  const id = (testid) => page.getByTestId(testid)
  try {
    await page.waitForFunction(() => !!window.agentkeeper)
    await page.setViewportSize({ width: 1280, height: 900 })
    const added = await page.evaluate((hosts) => Promise.all(hosts.map((host) => window.agentkeeper.runtime.add({ name: host, target: host }))), HOSTS)
    assert.equal(added.length, 3)
    const ids = await until(() => page.evaluate(async () => {
      const list = await window.agentkeeper.runtime.list()
      return list.length === 4 && list.every((r) => r.state === 'connected') && Object.fromEntries(list.map((r) => [r.kind === 'local' ? 'app' : r.label, r.id]))
    }), 'four connected runtimes', 25_000).catch(async (error) => {
      throw new Error(`${error.message}: ${JSON.stringify(await page.evaluate(() => window.agentkeeper.runtime.list().then((l) => l.map((r) => [r.label, r.state, r.failure, r.error]))))}`)
    })
    await page.evaluate(({ ids, root }) => Promise.all(Object.entries(ids).flatMap(([name, id]) =>
      ['one', 'two'].map((project) => window.agentkeeper.projects.add(`${id}~${root}/${name}-${project}`)))), { ids, root })
    await page.evaluate(() => { location.hash = '#/settings/machines' })

    const row = (name) => page.locator(`[data-testid=runtime-row][data-runtime-id="${ids[name]}"]`)
    const select = (name) => row(name).getByTestId('runtime-label').click()
    const edge = (label) => page.locator(`[data-testid=runtime-edge][aria-label="${label}"]`)
    const links = (name) => page.evaluate((runtimeId) => window.agentkeeper.machineLinks.request({ kind: 'list', runtimeId }).then((r) => r.state.links), ids[name])
    await id('runtime-map').waitFor()
    assert.equal(await id('runtime-row').count(), 4)
    await id('runtime-map').getByRole('button', { name: 'Set Up Delegation' }).waitFor()
    await shot('nothing-linked')
    pass('four runtimes, one card each, nothing linked')

    const connect = async (from, to, { access = 'Read-only', passOn = false, reverse = false } = {}) => {
      await row(from).getByTestId('runtime-link').click()
      await id('runtime-link-target').filter({ hasText: to === 'app' ? 'This computer' : to }).click()
      const form = id('runtime-link-form')
      await form.getByRole('radio', { name: access }).check()
      if (passOn) await id('runtime-pass-on').check()
      else if (access !== 'Full account access') assert.equal(await id('runtime-pass-on').isDisabled(), true)
      if (reverse) await form.getByRole('checkbox', { name: /^Also let/ }).check()
      if (from === 'app' && to === 'vm') await shot('setup')
      await id('runtime-link-save').click()
      await form.waitFor({ state: 'detached', timeout: 30_000 })
    }
    await connect('app', 'vm', { access: 'Project editing' })
    await connect('vm', 'gpu')
    await edge('This computer → vm: Project editing').waitFor()
    await edge('vm → gpu: Read-only').waitFor()
    await select('app')
    assert.match(await id('runtime-stop').innerText(), /Work stops at vm.*can’t continue to gpu/)
    await shot('chain-stops')
    pass('a chain shows where work stops')

    const [before] = await links('vm')
    await id('runtime-stop').getByRole('button', { name: 'Change Access' }).click()
    await page.getByRole('radio', { name: 'Full account access' }).check()
    await id('runtime-pass-on').check()
    await page.getByRole('radio', { name: 'Selected projects' }).check()
    await page.getByRole('checkbox', { name: 'app-one' }).count().then((n) => assert.equal(n, 0, 'offered the sender\'s projects'))
    await page.getByRole('checkbox', { name: 'vm-two' }).uncheck()
    await shot('change-access')
    await id('runtime-link-save').click()
    await edge('This computer → vm: Full account access').waitFor()
    const after = (await links('vm')).find((link) => link.id === before.id)
    assert.ok(after, 'the link was replaced')
    assert.deepEqual([after.policy, after.projects.map((p) => p.name)], [{ access: 'full', shared: false, delegate: true }, ['vm-one']])
    const sent = (await links('app')).find((link) => link.id === before.id)
    assert.deepEqual([sent.policy, sent.projects, sent.status], [after.policy, after.projects, 'online'])
    await select('app')
    assert.match((await id('runtime-reach').innerText()).replace(/\s+/g, ' '), /vm Directly Full account access gpu Through vm Read-only/)
    await shot('full-chain')
    pass('access changes in place on both ends, and the chain continues')

    await connect('app', 'mini', { reverse: true })
    await edge('This computer ↔ mini: Read-only').waitFor()
    await connect('gpu', 'app')
    await connect('mini', 'vm', { access: 'Project editing' })
    await select('app')
    assert.equal(await id('runtime-edge').count(), 5)
    await shot('many-links')
    const covered = await page.evaluate(() => {
      const boxes = (testid) => [...document.querySelectorAll(`[data-testid=${testid}]`)].map((e) => e.getBoundingClientRect())
      const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
      const labels = boxes('runtime-edge')
      return labels.some((a, i) => boxes('runtime-row').some((b) => hit(a, b)) || labels.slice(i + 1).some((b) => hit(a, b)))
    })
    assert.equal(covered, false)
    pass('two-way and return links stay readable')

    await page.setViewportSize({ width: 720, height: 900 })
    await id('runtime-list').waitFor()
    assert.equal(await id('runtimes-map').count(), 0)
    assert.equal(await id('runtime-edge').count(), 6)
    await shot('narrow-list')
    await page.setViewportSize({ width: 1280, height: 900 })
    await id('runtime-map').waitFor()
    pass('a narrow window shows the list, a wide one the map again')

    await edge('This computer ↔ mini: Read-only').click()
    assert.equal(await id('runtime-link-remove').count(), 2)
    await shot('link-selected')
    await id('runtime-link-remove').first().click()
    await edge('This computer ↔ mini: Read-only').waitFor({ state: 'detached' })
    await edge('mini → This computer: Read-only').waitFor()
    assert.equal((await links('app')).filter((l) => l.direction === 'outbound' && l.status !== 'revoked').length, 1)
    assert.equal((await links('mini')).some((l) => l.direction === 'inbound'), false)
    pass('removing one direction clears both records and keeps the other')

    fs.writeFileSync(at('cut-gpu'), '')
    spawnSync(at('bin/agentkeeperd'), ['stop'], { env: { ...env, AGENTKEEPER_DATA_DIR: at('gpu'), HOME: at('home') }, timeout: 20_000 })
    await until(async () => (await row('gpu').getAttribute('data-state')) !== 'connected', 'gpu to drop')
    await select('gpu')
    assert.equal(await id('runtime-row').count(), 4, 'a disconnected runtime got a second card')
    assert.equal(await id('runtime-unadded').count(), 0)
    await select('vm')
    await edge('vm → gpu: Read-only').click()
    await id('runtime-link-details').getByRole('button', { name: 'Test connection' }).click()
    await edge('vm → gpu: Read-only, Offline').waitFor({ timeout: 30_000 })
    await shot('offline')
    pass('a disconnected runtime keeps its card, and its broken link says so')
    assert.deepEqual(problems, [])
  } catch (error) {
    await page.screenshot({ path: path.join(shots ?? '/tmp', 'runtime-map-failure.png') }).catch(() => {})
    console.error(error, problems)
    process.exitCode = 1
  } finally {
    await app.close().catch(() => {})
    for (const host of HOSTS) spawnSync(at('bin/agentkeeperd'), ['stop'], { env: { ...env, AGENTKEEPER_DATA_DIR: at(host), HOME: at('home') }, timeout: 20_000 })
    fs.rmSync(root, { recursive: true, force: true })
  }
})()
