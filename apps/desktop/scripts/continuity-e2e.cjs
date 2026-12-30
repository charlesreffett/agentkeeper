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
    fs.writeFileSync(file, record('session_meta', { id: sdk, cwd: repo }) + msg('Original fixture') +
      msg('An older searchable needle') + Array.from({ length: 20 }, (_, i) => msg('Recent fixture ' + i)).join('') +
      record('event_msg', { type: 'item_completed', item: {
        type: 'CommandExecution', id: 'fixture', command: ['echo', 'lazy-output'], exit_code: 0,
        aggregated_output: 'deferred marker ' + 'a'.repeat(6000),
      } }))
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
    await page.getByText('Recent fixture 19', { exact: true }).first().waitFor()
    const loaded = () => page.evaluate(id => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions').getSession(id).events.length, id)
    assert.equal(await loaded(), 11)
    const transcript = page.locator('[data-conversation-transcript]').first()
    await transcript.getByRole('button', { name: /^Worked/ }).first().click()
    await transcript.getByRole('button', { name: /lazy-output/ }).first().click()
    await transcript.locator('pre').filter({ hasText: 'deferred marker' }).first().waitFor()
    await page.keyboard.press('ControlOrMeta+k')
    const search = page.getByRole('combobox', { name: 'Search sessions and messages' })
    await search.fill('nonmatching')
    await search.fill('searchable needle')
    await page.getByRole('option').filter({ hasText: 'An older searchable needle' }).first().click()
    await page.locator('[data-search-match="selected"]').filter({ hasText: 'An older searchable needle' }).waitFor()
    assert.equal(await loaded(), 11)
    await button('Close message search').click()
    await button('Load earlier messages').click()
    await page.waitForFunction(id => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions').getSession(id).events.length > 11, id)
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
    assert.ok(fs.readFileSync(output, 'utf8').includes('Original fixture'))
    await button('Session actions').click()
    await button('Fork conversation').click()
    await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(el => el.value.includes('From native CLI')))
    assert.ok(!page.url().includes(id))
    console.log('History paging, deferred output, search, PTY handoff, export and fork passed')
  } finally {
    await app?.close()
    fs.rmSync(profile, { recursive: true, force: true })
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
