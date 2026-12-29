// Run from apps/desktop after pnpm build. Pass --shots=<directory> for visual checks.
require('./background.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { _electron } = require('playwright-core')
const { startFixture } = require('./browser-e2e/fixture.cjs')

const shots = process.argv.find(arg => arg.startsWith('--shots='))?.slice(8)
const mac = process.platform === 'darwin'

async function launch(profile, run) {
  const env = { ...process.env, HOME: profile, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: '0' }
  delete env.ELECTRON_RENDERER_URL
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'], env })
  try {
    const page = await app.firstWindow({ timeout: 20_000 })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia)
    await run(page, app)
    assert.deepEqual(errors, [])
  } finally {
    await app.close()
  }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-shortcuts-'))
  const profile = path.join(root, 'profile')
  const site = await startFixture()
  try {
    fs.mkdirSync(profile)
    fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ harnessUpdateChecks: false, locale: 'en', localeChosen: true, voice: { pushToTalkShortcut: 'Control+Space' } }))
    await launch(profile, async (page, app) => {
      await page.waitForFunction(async () => (await window.agentkeeper.settings.get()).shortcuts.pushToTalk === 'Control+Space')
      const id = await page.evaluate(folder => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions')
        const id = store.createOrFocusDraft({ runtimeId: 'local', projectPath: 'local~' + folder, defaultHarnessId: 'claude-code', defaultModel: 'sonnet', defaultUseWorktree: false })
        Object.assign(store.sessions[id], { isDraft: false, status: 'idle', title: 'First' })
        location.hash = '#/sessions/' + id
        return id
      }, root)
      const chat = page.locator('textarea').first()
      const search = page.locator('#global-search-results')
      const find = page.getByPlaceholder('Find in conversation')
      const sidebar = page.locator('[data-side="left"][data-collapsible]').first()
      await chat.focus()
      await page.locator('[data-conversation-transcript]').first().waitFor()
      const press = key => page.keyboard.press('ControlOrMeta+' + key)
      const cyrillic = (key, code) => chat.dispatchEvent('keydown', {
        key, code, metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true,
      })
      if (mac) {
        const before = await sidebar.getAttribute('data-state')
        for (const key of ['Control+k', 'Control+b', 'Control+f']) await page.keyboard.press(key)
        assert.equal(await sidebar.getAttribute('data-state'), before)
        assert.equal(await find.isVisible(), false)
      }
      await press('Shift+K')
      assert.equal(await search.isVisible(), false)
      for (const open of [() => press('k'), () => cyrillic('л', 'KeyK')]) {
        await chat.focus()
        await open()
        await search.waitFor()
        await page.keyboard.press('Escape')
        await search.waitFor({ state: 'detached' })
      }
      await chat.focus()
      await press('f')
      await find.waitFor()
      await page.keyboard.press('Escape')
      await find.waitFor({ state: 'hidden' })
      await press('Equal')
      await page.waitForFunction(async () => (await window.agentkeeper.settings.get()).uiFontSize === 15)
      await press('0')
      await page.waitForFunction(async () => (await window.agentkeeper.settings.get()).uiFontSize === 14)
      await press('Shift+E')
      await page.getByRole('tab', { name: 'Files', exact: true }).waitFor()
      await chat.focus()
      await press('Shift+F')
      const floating = page.getByRole('region', { name: 'Session chat' })
      await floating.waitFor()
      assert.equal(await find.isVisible(), false)
      await press('Shift+F')
      await floating.waitFor({ state: 'hidden' })
      await page.locator('[data-conversation-transcript]').first().focus()
      await press('l')
      await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA')
      console.log('ok - chat, exact modifiers, focus layout, Cyrillic search')

      await page.keyboard.press('Control+Backquote')
      const terminal = page.locator('.xterm-helper-textarea:visible').first()
      await terminal.focus()
      await press('t')
      await page.waitForFunction(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('terminal').tabs.length === 2)
      await terminal.focus()
      await page.keyboard.press('Control+Backquote')
      await terminal.waitFor({ state: 'hidden' })
      console.log('ok - toggle terminal and add a tab')

      const url = site.url + '/'
      await page.evaluate(async ({ id, url }) => {
        const tab = await window.agentkeeper.browser.open({ sessionLocalId: id, projectPath: null, url })
        document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('rightPanel').reveal('browser:' + tab.id, id)
      }, { id, url })
      await page.locator('webview.shown').waitFor()
      await page.waitForFunction(url => {
        const view = document.querySelector('webview.shown')
        return view && !view.isLoading() && view.getURL() === url
      }, url)
      // A script in the page cannot synthesize the host's native shortcut.
      await page.evaluate(() => document.querySelector('webview.shown').executeJavaScript(
        "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', ctrlKey: !navigator.platform.includes('Mac'), metaKey: navigator.platform.includes('Mac'), bubbles: true }))"
      ))
      await app.evaluate(({ webContents }, url) => {
        const guest = webContents.getAllWebContents().find(w => w.getType() === 'webview' && w.getURL() === url)
        guest.focus()
        for (const type of ['keyDown', 'keyUp']) guest.sendInputEvent({
          type, keyCode: 'D', modifiers: [process.platform === 'darwin' ? 'meta' : 'control', 'shift'],
        })
      }, url)
      await page.getByRole('tab', { name: 'Diff', selected: true, exact: true }).waitFor()
      console.log('ok - browser shortcut')

      // Keep everything local. A stopped fixture should never call a harness.
      await page.evaluate(id => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions')
        store.interrupt = async target => { window.stopped = target }
        store.sessions[id].status = 'running'
      }, id)
      await press('Shift+S')
      await page.waitForFunction(id => window.stopped === id, id)
      await press('n')
      await page.waitForFunction(id => location.hash.startsWith('#/sessions/') && !location.hash.endsWith(id), id)
      const second = await page.evaluate(id => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions')
        store.sessions[id].status = 'blocked'
        const second = location.hash.split('/').pop()
        Object.assign(store.sessions[second], { isDraft: false, status: 'idle', title: 'Second' })
        return second
      }, id)
      const atSession = id => page.waitForFunction(id => location.hash === '#/sessions/' + id, id)
      await press('Shift+A')
      await atSession(id)
      await press('Shift+BracketRight')
      await atSession(second)
      await press('Shift+BracketLeft')
      await atSession(id)
      console.log('ok - stop, new session, attention and session navigation')

      await press('Comma')
      await page.waitForFunction(() => location.hash === '#/settings/general')
      // Russian PC produces a period on the physical slash key.
      await page.locator('body').dispatchEvent('keydown', {
        key: '.', code: 'Slash', metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true,
      })
      await page.getByTestId('shortcuts').waitFor()
      const record = page.getByTestId('shortcut-search-record')
      await page.getByTestId('shortcut-search-clear').click()
      await page.waitForFunction(async () => (await window.agentkeeper.settings.get()).shortcuts.search === null)
      await press('k')
      assert.equal(await search.isVisible(), false)
      await record.click()
      await press('b')
      await page.getByRole('alert').first().waitFor()
      await page.keyboard.press('Escape')
      await record.focus()
      await page.keyboard.press('Enter')
      await press('Shift+K')
      await page.waitForFunction(async () => (await window.agentkeeper.settings.get()).shortcuts.search === 'Mod+Shift+K')
      await press('k')
      assert.equal(await search.isVisible(), false)
      await press('Shift+K')
      await search.waitFor()
      console.log('ok - settings, conflict and immediate rebinding')
    })

    await launch(profile, async (page, app) => {
      // The Pinia store mounts before the desktop settings query resolves.
      await page.locator('button kbd').filter({ hasText: mac ? '⌘⇧K' : 'Ctrl+Shift+K' }).first().waitFor()
      await page.keyboard.press('ControlOrMeta+Shift+K')
      const search = page.locator('#global-search-results')
      await search.waitFor()
      await page.keyboard.press('Escape')
      await search.waitFor({ state: 'detached' })
      await page.keyboard.press('ControlOrMeta+Slash')
      await page.getByTestId('shortcut-search-reset').click()
      await page.waitForFunction(async () => (await window.agentkeeper.settings.get()).shortcuts.search === undefined)
      await page.keyboard.press('ControlOrMeta+k')
      await search.waitFor()
      await page.keyboard.press('Escape')
      await search.waitFor({ state: 'detached' })
      console.log('ok - restart and reset')
      await page.getByTestId('shortcuts-reset-all').click()
      await page.waitForFunction(async () => Object.keys((await window.agentkeeper.settings.get()).shortcuts).length === 0)
      if (!shots) return
      fs.mkdirSync(shots, { recursive: true })
      for (const locale of ['en', 'ru']) {
        await page.evaluate(locale => window.agentkeeper.i18n.setLocale(locale), locale)
        for (const theme of ['light', 'dark']) {
          await page.evaluate(theme => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('layout').setTheme(theme), theme)
          for (const width of [1480, 900]) {
            await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 850), width)
            await page.waitForFunction(width => innerWidth === width, width)
            await page.waitForTimeout(350)
            await page.screenshot({ path: path.join(shots, locale + '-' + theme + '-' + width + '.png') })
          }
        }
      }
    })
  } finally {
    site.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
