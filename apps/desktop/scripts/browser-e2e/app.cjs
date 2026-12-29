const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { _electron } = require('playwright-core')

async function until(check, what, ms = 15_000) {
  const deadline = Date.now() + ms
  let last
  while (Date.now() < deadline) {
    try {
      last = await check()
      if (last) return last
    } catch (error) {
      last = error
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`timed out: ${what} (${last instanceof Error ? last.message : JSON.stringify(last)})`)
}

/** The panel, link rules, and user-tab boundaries in the built app. */
async function runApp(site, { shots, live }) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-browser-app-'))
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-browser-repo-'))
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=Browser test', '-c', 'user.email=browser@example.com', 'commit', '-q', '--allow-empty', '-m', 'initial'])
  // Set when run inside a dev AgentKeeper; it would load that checkout's renderer.
  delete process.env.ELECTRON_RENDERER_URL
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'], env: { ...process.env, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: '0' } })
  let window
  const check = async (name, run) => {
    try {
      await run()
      console.log(`ok - app: ${name}`)
    } catch (error) {
      if (shots) await window.screenshot({ path: path.join(shots, 'app-failure.png') }).catch(() => {})
      error.message = `${name}: ${error.message}`
      throw error
    }
  }
  try {
    window = await app.firstWindow()
    window.setDefaultTimeout(15_000)
    const errors = []
    window.on('pageerror', (error) => errors.push(error.message))
    await window.waitForFunction(() => document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia)
    // Native dialogs block a test; answer them here and keep what was asked.
    await app.evaluate(({ dialog, shell, BrowserWindow }) => {
      const state = (globalThis.browserTest = { asked: [], answer: 0, opened: [], saves: 0 })
      dialog.showMessageBox = async (...args) => {
        state.asked.push(args.at(-1))
        return { response: state.answer, checkboxChecked: false }
      }
      shell.openExternal = async (url) => { state.opened.push(url) }
      BrowserWindow.getAllWindows()[0].setContentSize(1400, 900)
    })
    const asked = () => app.evaluate(() => globalThis.browserTest.asked.splice(0).map(({ message, detail }) => ({ message, detail })))
    const answer = (value) => app.evaluate((_, next) => { globalThis.browserTest.answer = next }, value)
    const opened = () => app.evaluate(() => globalThis.browserTest.opened.splice(0))
    /** Runs in the page itself, as its own script would. */
    const inPage = (part, expression) => app.evaluate(async ({ webContents }, { part, expression }) => {
      const contents = webContents.getAllWebContents().find((item) => item.getURL().includes(part))
      if (!contents) throw new Error(`no page for ${part}`)
      return contents.executeJavaScript(expression, true)
    }, { part, expression })
    /** The page on screen in the panel, or null. */
    const shownView = () => app.evaluate(async ({ BrowserWindow, webContents }) => {
      const found = await BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(`(() => {
        const view = [...document.querySelectorAll('webview')].find((item) => {
          const box = item.getBoundingClientRect()
          return getComputedStyle(item).visibility === 'visible' && box.left < innerWidth - 1 && box.top < innerHeight - 1
        })
        if (!view) return null
        const { x, y, width, height } = view.getBoundingClientRect()
        // Throws until the page is ready.
        try { return { id: view.getWebContentsId(), bounds: { x, y, width, height } } } catch { return null }
      })()`)
      return found && { bounds: found.bounds, url: webContents.fromId(found.id).getURL() }
    })
    const shoot = async (name) => {
      if (!shots) return
      await new Promise((resolve) => setTimeout(resolve, 400))
      // A page screenshot leaves native views out; only the system sees both,
      // and only with AGENTKEEPER_BACKGROUND=0.
      const id = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMediaSourceId().split(':')[1])
      const file = path.join(shots, `app-${name}.png`)
      try { execFileSync('screencapture', ['-x', '-o', `-l${id}`, file], { stdio: 'ignore' }) } catch { await window.screenshot({ path: file }) }
    }
    const pinia = (fn, arg) => window.evaluate(fn, arg)
    const button = (name) => window.getByRole('button', { name, exact: true })
    const address = window.getByLabel('Address', { exact: true })

    // The app opens a draft of its own at launch, which would replace the one made here.
    await window.waitForFunction(() => /^#\/sessions\/.+/.test(location.hash))
    const sessionId = await pinia((repo) => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions')
      return store.createOrFocusDraft({ runtimeId: 'local', projectPath: repo, defaultModel: 'sonnet', defaultEffort: 'low', defaultUseWorktree: false, defaultHarnessId: 'claude-code' })
    }, `local~${repo}`)
    await window.evaluate((id) => { location.hash = `#/sessions/${id}` }, sessionId)
    const tabs = () => window.evaluate((id) => window.agentkeeper.browser.list(id), sessionId)
    const follow = (url, modifiers = []) => window.evaluate(({ url }) => {
      document.querySelector('#e2e-link')?.remove()
      const link = Object.assign(document.createElement('a'), { id: 'e2e-link', href: url, textContent: 'link' })
      link.style.cssText = 'position:fixed;left:40%;top:0;z-index:99'
      document.body.append(link)
    }, { url }).then(() => window.locator('#e2e-link').click({ modifiers })).then(() => window.evaluate(() => document.querySelector('#e2e-link').remove()))

    await check('a local link opens beside the conversation', async () => {
      await follow(`${site.url}/`)
      await until(async () => (await shownView())?.url === `${site.url}/`, 'view shown')
      const pane = await window.locator('[data-browser-page]').boundingBox()
      const { bounds } = await shownView()
      for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(bounds[key] - pane[key]) <= 1, `${key}: view ${bounds[key]}, panel ${pane[key]}`)
      assert.equal(await address.inputValue(), `${site.url}/`)
      const composer = await window.locator('textarea').first().boundingBox()
      assert.ok(composer.width > 150, `composer is ${composer.width}px wide`)
      await shoot('panel')
    })

    await check('a page has no bridge, no Node, and no way to local files', async () => {
      assert.deepEqual(await inPage('/', '[typeof window.agentkeeper, typeof require, typeof process, window.opener]'), ['undefined', 'undefined', 'undefined', null])
      await inPage(site.url, `location.href = 'file:///etc/hosts'; 0`)
      await inPage(site.url, `fetch('file:///etc/hosts').then(() => 'read', () => 'blocked')`).then((result) => assert.equal(result, 'blocked'))
      assert.equal((await tabs())[0].url, `${site.url}/`)
      await address.fill('file:///etc/hosts')
      await address.press('Enter')
      await window.getByText('Browser action failed').first().waitFor()
      await new Promise((resolve) => setTimeout(resolve, 600))
      const toast = await window.locator('[data-sonner-toast]').first().boundingBox()
      assert.ok(await window.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-sonner-toaster]'), { x: toast.x + toast.width / 2, y: toast.y + toast.height / 2 }), 'the page covers the error message')
      assert.equal(await address.inputValue(), `${site.url}/`, 'the bar names the page on screen')
      assert.equal((await tabs())[0].url, `${site.url}/`)
    })

    await check('permissions ask with the origin, and are denied by default', async () => {
      await asked()
      assert.equal(await inPage(site.url, 'Notification.requestPermission()'), 'denied')
      const [question] = await asked()
      assert.ok(question.message.includes(site.url), question.message)
      assert.equal(await inPage(site.url, `new Promise((done) => navigator.geolocation.getCurrentPosition(() => done('ok'), (e) => done(e.code)))`), 1)
      assert.equal(await inPage(site.url, `navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'ok', (e) => e.name)`), 'NotAllowedError')
      assert.deepEqual(await asked(), [])
    })

    await check('a download waits for the user to choose a place', async () => {
      await app.evaluate(({ webContents }, url) => {
        const contents = webContents.getAllWebContents().find((item) => item.getURL().startsWith(url))
        contents.session.once('will-download', (_event, item) => {
          globalThis.browserTest.download = { options: item.getSaveDialogOptions(), path: item.getSavePath() }
          item.cancel()
        })
      }, site.url)
      await inPage(site.url, `location.href = '/download'; 0`)
      const download = await until(() => app.evaluate(() => globalThis.browserTest.download), 'download')
      assert.equal(download.path, '')
      assert.equal(path.dirname(download.options.defaultPath), await app.evaluate(({ app }) => app.getPath('downloads')))
    })

    await check('menus draw over the page and take clicks', async () => {
      await button('More browser actions').click()
      const item = window.getByRole('menuitem', { name: 'Zoom in' })
      await item.waitFor()
      const menu = await item.boundingBox()
      const { bounds } = await shownView()
      assert.ok(menu.y > bounds.y && menu.x > bounds.x, 'the menu overlaps the page')
      await shoot('menu')
      await item.click()
      await until(async () => (await tabs())[0].zoom === 1.1, 'zoomed')
      await window.evaluate((id) => window.agentkeeper.browser.command(id, 'zoomReset'), (await tabs())[0].id)
    })

    await check('a page cannot be attached without being asked for', async () => {
      const before = await app.evaluate(({ webContents }) => webContents.getAllWebContents().length)
      await window.evaluate((url) => {
        for (const src of [url, 'about:blank', 'about:blank#guess', document.querySelector('webview[data-browser-tab]').getAttribute('src')]) {
          const view = document.createElement('webview')
          view.className = 'rogue'
          view.setAttribute('src', src)
          view.setAttribute('preload', 'file:///etc/hosts')
          view.setAttribute('webpreferences', 'nodeIntegration=yes,sandbox=no')
          document.body.append(view)
        }
      }, `${site.url}/second`)
      await new Promise((resolve) => setTimeout(resolve, 500))
      assert.equal(await app.evaluate(({ webContents }) => webContents.getAllWebContents().length), before)
      await window.evaluate(() => document.querySelectorAll('.rogue').forEach((view) => view.remove()))
    })

    await check('zooming the app leaves the page zoom alone', async () => {
      const size = await window.evaluate(() => window.agentkeeper.settings.get().then((s) => s.uiFontSize))
      const setSize = (uiFontSize) => window.evaluate((uiFontSize) => window.agentkeeper.settings.set({ uiFontSize }), uiFontSize).then(() => new Promise((resolve) => setTimeout(resolve, 400)))
      const before = await inPage(site.url, 'devicePixelRatio')
      const appBefore = await window.evaluate(() => devicePixelRatio)
      await setSize(size + 3)
      try {
        assert.notEqual(await window.evaluate(() => devicePixelRatio), appBefore)
        assert.equal(await inPage(site.url, 'devicePixelRatio'), before)
        await window.evaluate((id) => window.agentkeeper.browser.command(id, 'reload'), (await tabs())[0].id)
        await new Promise((resolve) => setTimeout(resolve, 600))
        assert.equal(await inPage(site.url, 'devicePixelRatio'), before, 'after a navigation')
      } finally {
        await setSize(size)
      }
    })

    await check('find in page', async () => {
      await button('More browser actions').click()
      await window.getByRole('menuitem', { name: 'Find in page' }).click()
      await window.getByPlaceholder('Find in page').fill('button')
      await window.getByText('1 of 1').waitFor()
      await button('Close find bar').click()
      await until(shownView, 'shown again')
    })

    await check('developer tools open for the page', async () => {
      await button('More browser actions').click()
      await window.getByRole('menuitem', { name: 'Developer tools' }).click()
      const loaded = await until(() => app.evaluate(async ({ webContents }) => {
        const tools = webContents.getAllWebContents().find((item) => item.getURL().startsWith('devtools://'))
        return tools && tools.executeJavaScript('document.body.childElementCount > 0')
      }), 'devtools loaded')
      assert.equal(loaded, true)
      await button('More browser actions').click()
      await window.getByRole('menuitem', { name: 'Developer tools' }).click()
      await until(() => app.evaluate(({ webContents }) => !webContents.getAllWebContents().some((item) => item.getURL().startsWith('devtools://'))), 'devtools closed')
      await until(shownView, 'shown again')
    })

    await check('a picked element lands in the composer', async () => {
      await button('Pick an element').click()
      await window.getByText('Click an element on the page').waitFor()
      const point = await inPage(site.url, `(() => { document.querySelector('#save').scrollIntoView({ block: 'center' }); const r = document.querySelector('#save').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await new Promise((resolve) => setTimeout(resolve, 500))
      await shoot('picking')
      await app.evaluate(async ({ webContents }, { url, x, y }) => {
        const contents = webContents.getAllWebContents().find((item) => item.getURL().startsWith(url))
        for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) {
          contents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: type === 'mouseMove' ? undefined : 'left', clickCount: type === 'mouseMove' ? 0 : 1 })
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
      }, { url: site.url, ...point })
      await window.getByText('element-button-save.md').first().waitFor()
      await window.getByText('element-button-save.png').first().waitFor({ state: 'attached' }).catch(() => window.getByAltText('element-button-save.png').first().waitFor())
      assert.equal(await inPage(site.url, `document.querySelector('#out').textContent`), '', 'picking must not click the page')
      await shoot('picked')
    })

    await check('an annotated screenshot lands in the composer', async () => {
      await button('Annotate a screenshot').click()
      const dialog = window.getByRole('dialog')
      const image = dialog.locator('img')
      await image.waitFor()
      const box = await image.boundingBox()
      assert.ok(box.width > 100 && box.height > 100, JSON.stringify(box))
      await window.mouse.move(box.x + 20, box.y + 20)
      await window.mouse.down()
      await window.mouse.move(box.x + 140, box.y + 90, { steps: 4 })
      await window.mouse.up()
      await dialog.getByLabel('Note').fill('Make this larger')
      await shoot('annotate')
      await dialog.getByRole('button', { name: 'Attach to message' }).click()
      await window.getByText('annotation.md').first().waitFor()
      await until(shownView, 'shown again')
    })

    await check('links follow the rules in settings, and the modifier flips them', async () => {
      await asked()
      await answer(1)
      await follow('https://github.com/')
      assert.deepEqual(await until(async () => { const urls = await opened(); return urls.length && urls }, 'opened outside'), ['https://github.com/'])
      assert.equal((await asked()).length, 1, 'the confirmation stays')
      await follow(`${site.url}/second`, [process.platform === 'darwin' ? 'Meta' : 'Control'])
      assert.deepEqual(await until(async () => { const urls = await opened(); return urls.length && urls }, 'local link opened outside'), [`${site.url}/second`])
      assert.equal((await tabs()).length, 1)
      await answer(0)
    })

    await check('pop-ups become tabs; closing one returns to its neighbor', async () => {
      await inPage(site.url, `window.open('/second'); 0`)
      await until(async () => (await shownView())?.url.endsWith('/second'), 'pop-up shown')
      assert.equal(await inPage('/second', 'window.opener'), null)
      await button('Close Second').click()
      await until(async () => (await shownView())?.url === `${site.url}/`, 'first tab shown')
    })

    await check('project profiles are separate, and the app session is untouched', async () => {
      await address.fill(`${site.url}/set-cookie?who=first`)
      await address.press('Enter')
      await until(async () => (await tabs())[0].url.includes('set-cookie') && !(await tabs())[0].loading, 'cookie set')
      const seen = await window.evaluate(async (url) => {
        const same = await window.agentkeeper.browser.open({ sessionLocalId: 'local~other-a', projectPath: null, url })
        return same.id
      }, `${site.url}/cookie`)
      assert.ok(seen)
      await until(() => inPage('/cookie', 'document.body.innerText').then((text) => text.includes('cookie:none')), 'no cookie in another profile')
      assert.deepEqual(await app.evaluate(async ({ session }) => (await session.defaultSession.cookies.get({ name: 'who' })).length), 0)
      assert.equal((await tabs()).length, 1, 'another session\'s tab is not listed here')
      await window.evaluate(async () => { for (const tab of await window.agentkeeper.browser.list('local~other-a')) await window.agentkeeper.browser.close(tab.id) })
    })

    await check('a failed load is explained, and leaving the panel hides the page', async () => {
      await address.fill('http://localhost:1/')
      await address.press('Enter')
      await window.getByText('This page couldn’t be loaded').waitFor()
      assert.equal(await shownView(), null)
      await shoot('failed')
      await address.fill(`${site.url}/`)
      await address.press('Enter')
      await until(shownView, 'shown')
      await button('Open pane').click()
      await window.getByRole('menuitem', { name: 'Files', exact: true }).click()
      await until(async () => !(await shownView()), 'hidden')
      await window.getByRole('tab', { name: 'Fixture home' }).click()
      await until(shownView, 'shown')
    })

    await check('link settings save', async () => {
      await window.evaluate(() => { location.hash = '#/settings/links' })
      await until(async () => !(await shownView()), 'hidden in settings')
      await window.getByLabel(/Everything else/).selectOption('ask')
      await shoot('settings')
      await until(() => window.evaluate(() => window.agentkeeper.settings.get().then((s) => s.browser.links.other === 'ask')), 'saved')
      await window.evaluate((id) => { location.hash = `#/sessions/${id}` }, sessionId)
      await until(shownView, 'shown')
    })

    await check('reloading the app brings its tabs back', async () => {
      const before = await tabs()
      await window.reload()
      await window.waitForFunction(() => document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia)
      await until(async () => (await tabs())[0].title === before[0].title && !(await tabs())[0].loading, 'page loaded again')
      assert.deepEqual((await tabs()).map(({ id, url, canGoBack }) => ({ id, url, canGoBack })), before.map(({ id, url }) => ({ id, url, canGoBack: false })))
      assert.equal(await inPage(site.url, 'document.title'), before[0].title)
    })

    await check('a page that closes itself closes its tab', async () => {
      await inPage(site.url, 'window.close(); 0')
      await until(async () => !(await tabs()).length, 'tab closed')
    })

    if (live) await check('a live agent checks a page end to end', async () => {
      const id = await window.evaluate(({ repo, url }) => window.agentkeeper.sessions.start({
        projectPath: repo, harnessId: 'claude-code', permissionMode: 'bypassPermissions',
        initialPrompt: `This is an isolated feature check. Use only the browser_* tools from the agentkeeper MCP server. Open ${url}/ , take a snapshot, click the Save button, read the console error it causes, and take a screenshot. Change no files. Finish with the exact console error text.`,
      }), { repo: `local~${repo}`, url: site.url })
      try {
        await window.evaluate((id) => { location.hash = `#/sessions/${id}` }, id)
        const used = new Set()
        let shown = false
        await until(async () => {
          const [tab] = await window.evaluate((id) => window.agentkeeper.browser.list(id), id)
          if (tab?.lastAction) used.add(tab.lastAction.tool)
          if (!shown && tab && await shownView()) { shown = true; await shoot('agent') }
          if (tab) assert.equal(tab.owner, 'agent')
          return used.has('browser_screenshot')
        }, 'agent took a screenshot', 180_000)
        await window.getByText(/save failed/).first().waitFor({ timeout: 60_000 })
        assert.ok(used.has('browser_click') || used.has('browser_snapshot'), [...used].join())
        assert.ok(shown, 'the open panel follows the agent')
        await shoot('agent-done')
      } finally {
        await window.evaluate((id) => window.agentkeeper.sessions.terminate(id), id)
      }
      await until(async () => !(await window.evaluate((id) => window.agentkeeper.browser.list(id), id)).length, 'agent tabs closed')
    })

    assert.deepEqual(errors, [])
  } finally {
    await app.close()
    fs.rmSync(profile, { recursive: true, force: true })
    fs.rmSync(repo, { recursive: true, force: true })
  }
}

module.exports = { runApp }
