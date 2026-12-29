// POSIX smoke test after building desktop. Uses a disposable profile and fake CLI.
require('./background.cjs')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { _electron } = require('playwright-core')

;(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-continuity-'))
  const repo = fs.realpathSync(profile)
  const bin = path.join(repo, 'codex-fixture')
  const sdk = randomUUID()
  const day = path.join(repo, 'sessions/2026/12/23')
  const file = path.join(day, 'rollout-2026-12-23T10-00-00-' + sdk + '.jsonl')
  const record = (type, payload) => JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\n'
  const msg = text => record('event_msg', { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text }] } })
  const env = { ...process.env, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: '0', CODEX_HOME: repo, CODEX_BIN: bin }
  delete env.ELECTRON_RENDERER_URL
  let app
  try {
    fs.mkdirSync(day, { recursive: true })
    fs.writeFileSync(file, record('session_meta', { id: sdk, cwd: repo }) + msg('Original fixture'))
    fs.writeFileSync(bin, `#!/bin/sh
[ "$1" = resume ] && [ "$2" = "${sdk}" ] || exit 1
pwd > "$CODEX_HOME/where"
printf '%s' '${msg('From native CLI')}' >> '${file}'
echo ready
read input
`, { mode: 0o755 })
    fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ harnessUpdateChecks: false, locale: 'en', harnessBins: { codex: bin } }))
    app = await _electron.launch({ executablePath: require('electron'), args: ['.'], env })
    const page = await app.firstWindow({ timeout: 20000 })
    page.setDefaultTimeout(8000)
    page.on('pageerror', e => console.error(e.message))
    page.on('dialog', d => d.accept())
    const button = name => page.getByRole('button', { name, exact: true }).first()
    await page.getByRole('button', { name: /^Inbox/ }).waitFor()
    const draft = await page.evaluate(projectPath => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions')
      const id = store.createOrFocusDraft({ runtimeId: 'local', projectPath: `local~${projectPath}`, defaultHarnessId: 'codex', defaultModel: 'fixture', defaultUseWorktree: false })
      location.hash = '#/sessions/' + id
      return id
    }, repo)
    await page.waitForFunction(id => location.hash.endsWith(id), draft)
    await button('Session actions').click()
    await button('Resume in AgentKeeper chat').click()
    const dialog = page.getByRole('dialog').filter({ has: page.locator('form select') })
    await dialog.locator('select').selectOption('codex')
    await dialog.getByLabel('CLI session ID').fill(sdk)
    await dialog.locator('form button[type=submit]').click()
    await dialog.waitFor({ state: 'hidden' })
    const id = await page.evaluate(() => location.hash.split('/').pop())
    assert.notEqual(id, draft)
    await page.getByText('Original fixture', { exact: true }).first().waitFor()
    await button('Session actions').click()
    await button('Resume in terminal').click()
    await button('Show terminal').waitFor()
    await page.waitForFunction(async () => (await window.agentkeeper.sessions.terminalOwners('local')).length === 1)
    for (let i = 0; i < 60 && !fs.existsSync(path.join(repo, 'where')); i++) await page.waitForTimeout(50)
    assert.equal(fs.readFileSync(path.join(repo, 'where'), 'utf8').trim(), repo)
    await button('Resume in AgentKeeper chat').click()
    await page.getByText('From native CLI', { exact: true }).first().waitFor()
    assert.deepEqual(await page.evaluate(() => window.agentkeeper.sessions.terminalOwners('local')), [])
    await button('Session actions').click()
    const output = path.join(profile, 'conversation.md')
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, output)
    await button('Export conversation').click()
    for (let i = 0; i < 60 && !fs.existsSync(output); i++) await page.waitForTimeout(50)
    assert.ok(fs.readFileSync(output, 'utf8').includes('From native CLI'))
    await button('Session actions').click()
    await button('Fork conversation').click()
    await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(el => el.value.includes('From native CLI')))
    assert.ok(!page.url().includes(id))
    console.log('Native PTY handoff, transcript refresh, export and fork passed')
  } finally {
    await app?.close()
    fs.rmSync(profile, { recursive: true, force: true })
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
