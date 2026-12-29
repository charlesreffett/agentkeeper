// Run after building the desktop app with node scripts/inbox-e2e.cjs.
require('./background.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { _electron } = require('playwright-core')

// Sessions left behind by a usage limit, as a restart finds them: one still
// waiting to continue, two whose hold is already gone.
function seedStopped(profile) {
  const db = new DatabaseSync(path.join(profile, 'agentkeeper.db'))
  const at = Date.now() - 60_000
  for (const id of ['limit', 'error', 'open']) {
    db.prepare(`INSERT INTO sessions(local_id, title, status, initial_prompt, started_at, last_activity_at, last_user_message_at)
      VALUES (?, ?, 'error', 'hi', ?, ?, ?)`).run(id, 'Stopped ' + id, at, at, at - 1000)
    db.prepare(`INSERT INTO agents(local_id, session_local_id, status, is_entry_point, started_at, last_activity_at)
      VALUES (?, ?, 'error', 1, ?, ?)`).run(id, id, at, at)
  }
  const info = { sessionId: 'limit', agentLocalId: 'limit', resetsAt: at, windowLabel: '5-hour', autoContinue: false, nextAttemptAt: null }
  db.prepare('INSERT INTO session_context(agent_id, recovery) VALUES (?, ?)').run('limit', JSON.stringify({ info, replay: [] }))
  db.close()
}

function savedStatuses(profile) {
  const db = new DatabaseSync(path.join(profile, 'agentkeeper.db'), { readOnly: true })
  const rows = db.prepare(`SELECT s.status AS session, a.status AS agent, c.recovery FROM sessions s
    JOIN agents a ON a.session_local_id = s.local_id LEFT JOIN session_context c ON c.agent_id = a.local_id`).all()
  db.close()
  return rows.map(row => ({ ...row }))
}

;(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-inbox-'))
  const env = { ...process.env, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: '0' }
  delete env.ELECTRON_RENDERER_URL
  let app
  try {
    fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ harnessUpdateChecks: false, locale: 'en' }))
    const launch = async () => {
      app = await _electron.launch({ executablePath: require('electron'), args: ['.'], env })
      const page = await app.firstWindow({ timeout: 20000 })
      page.setDefaultTimeout(8000)
      await page.getByRole('button', { name: /^Inbox/ }).waitFor()
      return page
    }
    await launch()
    await app.close()
    seedStopped(profile)

    let page = await launch()
    let button = name => page.getByRole('button', { name })
    await button(/^Inbox.*3/).click()
    const inbox = page.getByRole('dialog', { name: 'Inbox' })
    await inbox.getByText('Usage limit', { exact: true }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-inbox.png' })
    await button('Dismiss Stopped error').click()
    await inbox.getByText('Stopped error').waitFor({ state: 'detached' })
    await inbox.getByText('Stopped limit').click()
    await page.getByText('Usage limit reached').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-limit.png' })
    await inbox.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click()
    await page.getByText('Usage limit reached').waitFor({ state: 'detached' })
    await button(/^Inbox.*1/).click()
    assert.equal(await inbox.getByText('Stopped limit').count(), 0)
    await inbox.getByText('Stopped open').click()
    await page.getByText('This session stopped with an error.').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-error.png' })
    await inbox.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click()
    await page.getByText('This session stopped with an error.').waitFor({ state: 'detached' })
    await app.close()
    assert.deepEqual(savedStatuses(profile), Array(3).fill({ session: 'idle', agent: 'suspended', recovery: null }))

    page = await launch()
    button = name => page.getByRole('button', { name })
    await button(/^Inbox/).click()
    await page.getByText('You’re all caught up.').waitFor()
    await page.keyboard.press('Escape')
    console.log('Usage limits and errors stay dismissed after a restart')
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
