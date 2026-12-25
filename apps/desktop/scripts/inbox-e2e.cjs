// Run after building the desktop app with node scripts/inbox-e2e.cjs.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { _electron } = require('playwright-core')

;(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-inbox-'))
  const env = { ...process.env, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: '0' }
  delete env.ELECTRON_RENDERER_URL
  let app
  try {
    fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ harnessUpdateChecks: false, locale: 'en' }))
    app = await _electron.launch({ executablePath: require('electron'), args: ['.'], env })
    const page = await app.firstWindow({ timeout: 20000 })
    page.setDefaultTimeout(8000)
    const button = name => page.getByRole('button', { name })
    await button(/^Inbox/).waitFor()
    const id = await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions')
      for (const status of ['blocked', 'idle', 'completed']) {
        const id = store.createOrFocusDraft({ runtimeId: 'local', projectPath: null, defaultHarnessId: 'claude-code', defaultModel: 'sonnet', defaultUseWorktree: false })
        Object.assign(store.sessions[id], {
          isDraft: false, status, title: 'Inbox fixture ' + status, currentTurnEndedAt: Date.now(),
        })
        if (status === 'completed') return id
      }
    })
    await button(/^Inbox.*1/).click()
    const dialog = page.getByRole('dialog', { name: 'Inbox' })
    for (const name of ['Needs you', 'Ready for review', 'Completed']) {
      await dialog.getByRole('heading', { name: new RegExp(name) }).waitFor()
    }
    assert.equal(await button(/^Dismiss Inbox fixture/).count(), 2)
    await button('Dismiss Inbox fixture idle').click()
    await dialog.getByText('Inbox fixture idle').waitFor({ state: 'detached' })
    await dialog.getByText('Inbox fixture completed').click()
    await dialog.waitFor({ state: 'hidden' })
    await page.waitForFunction(id => location.hash.includes(id), id)
    console.log('Inbox badge, grouping, dismissal and navigation passed')
  } finally {
    await app?.close()
    fs.rmSync(profile, { recursive: true, force: true })
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
