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

async function until(read, expected, what) {
  const deadline = Date.now() + 8000
  let value
  do {
    value = await read()
    if (value === expected) return
    await new Promise(resolve => setTimeout(resolve, 100))
  } while (Date.now() < deadline)
  assert.equal(value, expected, what)
}

// Statuses are sent the way the runtime's are; notifications are recorded instead of shown.
async function checkAlerts(app, page, folder) {
  const badge = () => app.evaluate(({ app }) => app.getBadgeCount())
  // One blocked fixture is still open. Windows shows an overlay that cannot be read back.
  const badged = process.platform === 'darwin'
  if (badged) await until(badge, 1, 'badge matches the Inbox')
  await app.evaluate(({ Notification }) => {
    globalThis.shownAlerts = []
    Notification.prototype.show = function () { globalThis.shownAlerts.push(this.title + ': ' + this.body) }
  })
  const shown = () => app.evaluate(() => globalThis.shownAlerts.splice(0))
  const id = await page.evaluate(folder => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions')
    const id = store.createOrFocusDraft({ runtimeId: 'local', projectPath: 'local~' + folder, defaultHarnessId: 'claude-code', defaultModel: 'sonnet', defaultUseWorktree: false })
    Object.assign(store.sessions[id], { isDraft: false, status: 'running', title: 'Alert fixture' })
    return id
  }, folder)
  const send = (...updates) => app.evaluate(({ BrowserWindow }, { id, updates }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]
    for (const [channel, update] of updates) webContents.send(channel, { ...update, ...(channel === 'approvals:changed' ? { sessionLocalId: id } : { sessionId: id }) })
  }, { id, updates })
  const status = (value, more) => ['session:status', { status: value, ...more }]
  const alertFor = async (...updates) => {
    await send(...updates)
    const first = await app.evaluate(async () => {
      for (let i = 0; i < 50 && !globalThis.shownAlerts.length; i++) await new Promise(resolve => setTimeout(resolve, 100))
      return globalThis.shownAlerts.length
    })
    // Long enough for a second alert about the same event.
    if (first) await page.waitForTimeout(1000)
    return shown()
  }
  assert.deepEqual(await alertFor(status('idle')), ['Session finished: Alert fixture'])
  assert.deepEqual(await alertFor(status('running'), status('error')), ['Session failed: Alert fixture'])
  if (badged) await until(badge, 2, 'badge follows a new error')
  // The window reads what is pending from the runtime, which has no approval for this fixture.
  const pendingFor = toolName => app.evaluate(({ ipcMain }, { id, toolName }) => {
    globalThis.listApprovals ??= ipcMain._invokeHandlers.get('approvals:list')
    ipcMain.removeHandler('approvals:list')
    ipcMain.handle('approvals:list', toolName
      ? () => [{ id: 'local~' + toolName, sessionLocalId: id, agentLocalId: id, agentLabel: null, status: 'pending', createdAt: Date.now(), request: { id: 'call-' + toolName, kind: 'other', title: toolName, toolName, options: [] } }]
      : globalThis.listApprovals)
  }, { id, toolName })
  for (const [toolName, title] of [['Bash', 'Approval needed'], ['AskUserQuestion', 'Question for you']]) {
    await pendingFor(toolName)
    assert.deepEqual(await alertFor(status('running'), ['approvals:changed', { approvalId: 'local~' + toolName, status: 'pending' }]), [title + ': Alert fixture'])
    await pendingFor(null)
    await send(['approvals:changed', { approvalId: 'local~' + toolName, status: 'allowed' }])
  }

  const says = (type, content) => ['session:event', { message: { type, message: { role: type, content } } }]
  const asks = (id, name) => says('assistant', [{ type: 'tool_use', id, name, input: {} }])
  const returns = id => says('user', [{ type: 'tool_result', tool_use_id: id, content: '' }])
  assert.deepEqual(await alertFor(asks('waits', 'question')), ['Question for you: Alert fixture'])
  if (badged) await until(badge, 2, 'a waiting question counts')
  assert.deepEqual(await alertFor(returns('waits'), status('idle')), ['Session finished: Alert fixture'])
  if (badged) await until(badge, 1, 'an answered question does not')
  assert.deepEqual(await alertFor(status('running'), asks('returns', 'request_user_input_async'), returns('returns')), [])
  assert.deepEqual(await alertFor(status('idle')), ['Question for you: Alert fixture'])
  await send(status('running'))
  await assert.rejects(page.evaluate(id => window.agentkeeper.notifications.trigger(id, 'x', 'nonsense', true), id), /Unknown notification reason/)
  console.log('Alerts name their reason')

  const row = page.locator('[data-project-row]').filter({ hasText: path.basename(folder) })
  const muteItem = page.getByTestId('project-mute')
  await row.hover()
  await row.getByRole('button', { name: /^Actions for/ }).click()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-mute-menu.png' })
  await muteItem.click()
  await until(() => page.evaluate(async () => (await window.agentkeeper.settings.get()).notificationMutes.projects.length), 1, 'project is muted')
  assert.deepEqual(await alertFor(status('error')), [])
  await page.getByRole('button', { name: /^Inbox.*2/ }).click()
  await page.getByRole('dialog', { name: 'Inbox' }).getByText('Alert fixture').waitFor()
  await page.keyboard.press('Escape')
  if (badged) await until(badge, 2, 'a muted session still counts')

  await page.evaluate(() => { location.hash = '#/settings/general' })
  const muted = page.getByTestId('muted-notifications')
  await muted.getByText(path.basename(folder), { exact: true }).waitFor()
  await page.evaluate(() => { location.hash = '#/settings/machines/connection' })
  await page.getByTestId('runtime-mute').click()
  await page.evaluate(() => { location.hash = '#/settings/general' })
  await until(() => muted.getByRole('listitem').count(), 2, 'project and machine are listed')
  await muted.scrollIntoViewIfNeeded()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-mutes.png' })
  for (const left of [1, 0]) {
    await muted.getByRole('button').first().click()
    await until(() => muted.getByRole('listitem').count(), left, 'a mute is undone')
  }
  assert.deepEqual(await alertFor(status('running'), status('error')), ['Session failed: Alert fixture'])
  console.log('Muted sessions are silent but stay in the Inbox')

  if (!badged) return
  const badgeSwitch = page.getByRole('switch', { name: 'Show Inbox count on the app icon' })
  await badgeSwitch.click()
  await until(badge, 0, 'the setting hides the badge')
  await badgeSwitch.click()
  await until(badge, 2, 'the setting shows the badge again')
  await page.reload()
  await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__)
  await until(badge, 0, 'a reload drops sessions that only this window knew')
  console.log('The app badge follows the Inbox, the setting and a reload')
}

;(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-inbox-'))
  const env = { ...process.env, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: '0' }
  delete env.ELECTRON_RENDERER_URL
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-inbox-project-')))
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
    const first = await launch()
    await first.evaluate(folder => window.agentkeeper.projects.add('local~' + folder), folder)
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
    await checkAlerts(app, page, folder)
  } finally {
    await app?.close()
    fs.rmSync(profile, { recursive: true, force: true })
    fs.rmSync(folder, { recursive: true, force: true })
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
