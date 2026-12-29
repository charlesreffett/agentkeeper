// Dedicated region-layout regression suite. Uses a disposable profile and repository.
// Built app: pnpm --filter desktop test:layout
// Running dev renderer (without overwriting dev build artifacts):
// pnpm --filter desktop test:layout --renderer-url=http://localhost:5174
require('./background.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { _electron } = require('playwright-core')

async function until(check, description) {
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  throw new Error('Timed out: ' + description)
}

;(async () => {
  const dir = fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/tmp' : os.tmpdir(), 'ak-layout-'))
  const profile = path.join(dir, 'profile')
  const repo = path.join(dir, 'repo')
  fs.mkdirSync(profile)
  fs.mkdirSync(repo)
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ harnessUpdateChecks: false }))
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=Layout', '-c', 'user.email=layout@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'fixture'])
  fs.writeFileSync(path.join(repo, 'fixture.txt'), 'layout regression fixture\n')
  const env = { ...process.env, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: '0' }
  delete env.ELECTRON_RENDERER_URL
  const url = process.argv.find(arg => arg.startsWith('--renderer-url='))?.split('=').slice(1).join('=')
  if (url) env.ELECTRON_RENDERER_URL = url
  let app
  let passed = false
  let page
  const errors = []
  try {
    app = await _electron.launch({ executablePath: process.env.ELECTRON_PATH || require('electron'), args: ['.'], env })
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile, 'test profile is isolated')
    page = await app.firstWindow()
    page.setDefaultTimeout(10000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1500, 1000))
    await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia._s.get('sessions'))
    const id = await page.evaluate(async repo => {
      const sessions = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions')
      return sessions.createOrFocusDraft({ runtimeId: 'local', projectPath: `local~${repo}`, defaultModel: 'sonnet', defaultEffort: 'low', defaultUseWorktree: false, defaultHarnessId: 'claude-code' })
    }, repo)
    await page.evaluate(id => { location.hash = '#/sessions/' + id }, id)
    await page.waitForFunction(id => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('rightPanel')?.sessionId === id, id)
    const state = fn => page.evaluate(fn)
    const seed = async (regions = {}) => {
      await state(() => {
        const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('rightPanel')
        for (const id of [...s.paneIds]) s.closeTab(id)
        s.open = true
        s.setWidth(0.36)
        s.setRegionSizes({ top: 0.3, bottom: 0.3, side: 0.5 })
      })
      await page.evaluate(regions => {
        const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('rightPanel')
        for (const [id, region] of Object.entries(regions)) { s.reveal(id); s.moveToRegion(id, region) }
      }, regions)
      await page.locator('[data-session-container]').waitFor()
      await page.evaluate(() => new Promise(requestAnimationFrame))
    }
    const box = async locator => {
      const rect = await locator.boundingBox()
      assert.ok(rect, 'element must have visible bounds')
      return rect
    }
    const tab = name => page.getByRole('tab', { name, exact: true })
    const handle = name => page.locator('[data-pane-resizer="' + name + '"]')
    const preview = () => page.locator('[data-pane-drop-target]')
    const regionOf = name => tab(name).evaluate(e => e.closest('[role="tablist"]').getAttribute('aria-label'))
    const check = async (name, fn) => {
      await fn()
      assert.deepEqual(errors, [], 'no renderer exceptions')
      console.log('ok - ' + name)
    }
    const startDrag = async name => {
      const r = await box(tab(name))
      await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
      await page.mouse.down()
      await page.mouse.move(r.x + r.width / 2 + 18, r.y + r.height / 2 + 20, { steps: 4 })
      await page.locator('[data-pane-drop-overlay]').waitFor()
    }
    const hoverTarget = async (x, y) => {
      const bounds = await box(page.locator('[data-pane-drop-overlay]'))
      const point = { x: bounds.x + bounds.width * x, y: bounds.y + bounds.height * y }
      // Native HTML drag requires entering and then moving over the target.
      await page.mouse.move(point.x, point.y)
      await page.mouse.move(point.x + 1, point.y + 1)
      await preview().waitFor()
    }
    const dragTo = async (name, destination, x, y) => {
      await startDrag(name)
      await hoverTarget(x, y)
      await page.mouse.up()
      await page.locator('[data-pane-drop-overlay]').waitFor({ state: 'detached' })
      await until(async () => await regionOf(name) === destination, 'tab arrives in ' + destination)
    }
    const resize = async (name, dx, dy) => {
      const divider = handle(name)
      const before = await box(divider)
      const vertical = await divider.getAttribute('aria-orientation') === 'vertical'
      assert.equal(await divider.evaluate(e => getComputedStyle(e).getPropertyValue('-webkit-app-region')), 'no-drag')
      const x = before.x + before.width / 2
      const y = before.y + before.height / 2
      assert.equal(await divider.evaluate((e, { x, y }) => e.contains(document.elementFromPoint(x, y)), { x, y }), true)
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + dx, y + dy, { steps: 8 })
      await page.mouse.up()
      await until(async () => {
        const after = await box(divider)
        return Math.abs((vertical ? after.x - before.x : after.y - before.y) - (vertical ? dx : dy)) < 3
      }, name + ' resizes by requested distance')
    }

    await check('empty picker reserves a resizable sidebar column', async () => {
      await seed()
      const chat = await box(page.locator('[data-session-container]'))
      const picker = await box(page.locator('[data-open-pane]').first().locator('..'))
      assert.ok(Math.abs(chat.x + chat.width - picker.x) < 2, 'picker must not overlay the session')
      assert.ok(picker.width >= 280)
      await resize('side-width', -40, 0)
      await page.getByRole('button', { name: 'Files', exact: true }).click()
      await tab('Files').waitFor()
      await page.getByRole('button', { name: 'Close Files', exact: true }).click()
      await page.locator('[data-open-pane]').first().waitFor()
      const after = await box(page.locator('[data-session-container]'))
      assert.ok(Math.abs(after.width - (chat.width - 40)) < 3, 'closing last tab preserves sidebar allocation')
    })

    await check('real drag out/back recreates dividers that remain resizable on both axes', async () => {
      await seed({ files: 'side-top', git: 'focus-bottom' })
      for (let cycle = 0; cycle < 2; cycle++) {
        await dragTo('Git Changes', 'Main top', 0.2, 0.12)
        await resize('main-top', 0, 30)
        await dragTo('Git Changes', 'Main bottom', 0.2, 0.85)
        await resize('main-bottom', 0, -30)
        await dragTo('Git Changes', 'Side top', 0.85, 0.5)
        assert.equal(await handle('main-bottom').count(), 0)
        await resize('side-width', cycle ? 25 : -25, 0)
        await dragTo('Git Changes', 'Side bottom', 0.85, 0.9)
        await resize('side-split', 0, 30)
        await dragTo('Git Changes', 'Main bottom', 0.2, 0.85)
        await resize('main-bottom', 0, 25)
      }
    })

    await check('only the hovered destination is painted; sidebar middle joins without splitting', async () => {
      await seed({ files: 'side-top', git: 'focus-bottom' })
      await startDrag('Git Changes')
      await page.mouse.move(20, 200)
      await preview().waitFor({ state: 'detached' })
      await hoverTarget(0.85, 0.1)
      assert.equal(await preview().count(), 1)
      assert.equal(await preview().getAttribute('data-pane-drop-target'), 'side-top')
      await hoverTarget(0.85, 0.5)
      assert.equal(await preview().getAttribute('data-pane-drop-target'), 'side-middle')
      const whole = await box(preview())
      const overlay = await box(page.locator('[data-pane-drop-overlay]'))
      assert.ok(Math.abs(whole.height - overlay.height) < 2)
      await hoverTarget(0.85, 0.9)
      assert.equal(await preview().getAttribute('data-pane-drop-target'), 'side-bottom')
      await hoverTarget(0.85, 0.5)
      await page.mouse.up()
      await until(async () => await regionOf('Git Changes') === 'Side top', 'middle joins existing group')
      assert.equal(await handle('side-split').count(), 0)
    })

    await check('collapsed sidebar gives main previews full width; empty sidebar edges stay whole', async () => {
      await seed({ files: 'focus-bottom', git: 'focus-top' })
      await startDrag('Git Changes')
      await hoverTarget(0.2, 0.1)
      const main = await box(preview())
      const outer = await box(page.locator('[data-pane-drop-overlay]'))
      assert.ok(Math.abs(main.width - outer.width) < 2)
      for (const y of [0.1, 0.5, 0.9]) {
        await hoverTarget(0.85, y)
        assert.equal(await preview().getAttribute('data-pane-drop-target'), 'side')
        assert.ok(Math.abs((await box(preview())).height - outer.height) < 2)
      }
      await page.mouse.up()
    })

    await check('occupied previews match resized pane bounds in all four regions', async () => {
      for (const region of ['focus-top', 'focus-bottom', 'side-top', 'side-bottom']) {
        await seed({ files: region, git: region.startsWith('side') ? 'focus-bottom' : 'side-top' })
        if (region === 'focus-top') await resize('main-top', 0, 80)
        else if (region === 'focus-bottom') await resize('main-bottom', 0, -80)
        else await resize('side-width', -80, 0)
        const content = await box(page.locator('#pane-content-files'))
        await startDrag('Git Changes')
        const overlay = await box(page.locator('[data-pane-drop-overlay]'))
        const expected = { ...content }
        // Upper strips (including a lone lower sidebar group) live in the app header.
        if (region !== 'focus-bottom') {
          expected.height += expected.y - overlay.y
          expected.y = overlay.y
        }
        await hoverTarget((content.x + content.width / 2 - overlay.x) / overlay.width,
          (content.y + content.height / 2 - overlay.y) / overlay.height)
        const target = await box(preview())
        for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(target[key] - expected[key]) < 2, region + ' ' + key)
        await page.mouse.up()
      }
    })

    await check('sidebar expand/restore and header actions stay clickable', async () => {
      await seed({ files: 'side-top' })
      const expand = page.getByRole('button', { name: 'Expand pane', exact: true })
      const assertClickable = async locator => {
        assert.equal(await locator.evaluate(e => {
          const r = e.getBoundingClientRect()
          return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        }), true, 'control is not clipped or covered')
      }
      await assertClickable(expand)
      await expand.click()
      await page.locator('.floating').waitFor()
      await page.getByRole('button', { name: 'Restore pane', exact: true }).click()
      await page.locator('.floating').waitFor({ state: 'detached' })
      await assertClickable(expand)
      await assertClickable(page.getByRole('button', { name: 'Session actions', exact: true }))
      await tab('Files').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Close Files', exact: true }).click()
      await tab('Files').waitFor({ state: 'detached' })
    })

    await check('title bar headers drag the window while their controls stay clickable', async () => {
      // Input injected by Playwright never reaches the OS, so replay how Electron
      // builds the region: document order, drag adds and no-drag subtracts.
      const draggable = locator => locator.evaluate(target => {
        const r = target.getBoundingClientRect()
        const x = r.x + r.width / 2, y = r.y + r.height / 2
        let result = false
        for (const e of document.querySelectorAll('*')) {
          const mode = getComputedStyle(e).getPropertyValue('-webkit-app-region')
          if (mode === 'none') continue
          const b = e.getBoundingClientRect()
          if (x >= b.left && x < b.right && y >= b.top && y < b.bottom) result = mode === 'drag'
        }
        return result
      })
      const assertControls = async () => {
        for (const control of await page.locator('#workspace-header button:visible, [data-app-header-actions] button:visible').all()) {
          assert.equal(await draggable(control), false, 'control receives clicks')
        }
      }
      const chat = page.locator('#workspace-header > header')
      const gap = page.locator('[data-window-drag-gap]')
      await seed()
      await state(() => { document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('rightPanel').open = false })
      assert.equal(await draggable(chat), true, 'chat header drags with the panel closed')
      await assertControls()
      await seed({ files: 'side-top', git: 'side-top', diff: 'side-top', terminal: 'side-top' })
      assert.equal(await draggable(chat), true, 'chat header drags beside the panel')
      await state(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('rightPanel').setWidth(0.01))
      await until(async () => (await box(page.locator('#pane-content-terminal'))).width < 300, 'sidebar reaches its minimum')
      assert.ok((await box(gap)).width >= 32, 'a full tab strip keeps a grab area')
      assert.equal(await draggable(gap), true, 'sidebar header drags')
      const expand = page.getByRole('button', { name: 'Expand pane', exact: true })
      assert.equal(await expand.evaluate(e => {
        const r = e.getBoundingClientRect()
        return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      }), true, 'grab area does not push controls out')
      assert.equal(await draggable(expand), false)
      await page.getByRole('button', { name: 'Session actions', exact: true }).click()
      assert.equal(await draggable(page.getByRole('dialog')), false, 'popover receives clicks')
      await page.keyboard.press('Escape')
    })

    await check('terminal resizes and expands in main and sidebar regions', async () => {
      await seed({ terminal: 'focus-bottom', files: 'side-top' })
      await resize('main-bottom', 0, -45)
      await dragTo('Terminal', 'Side bottom', 0.85, 0.9)
      await resize('side-split', 0, -35)
      const group = page.getByRole('tablist', { name: 'Side bottom', exact: true }).locator('..')
      await group.getByRole('button', { name: 'Expand pane', exact: true }).click()
      await page.locator('.floating').waitFor()
      await page.getByRole('button', { name: 'Restore pane', exact: true }).click()
      await page.locator('.floating').waitFor({ state: 'detached' })
      await resize('side-split', 0, 35)
      await dragTo('Terminal', 'Main bottom', 0.2, 0.9)
      await resize('main-bottom', 0, 35)
    })

    await check('sidebar stops at 280px and pane growth preserves the session minimum', async () => {
      await seed({ files: 'side-top', git: 'focus-bottom' })
      const pull = async (name, dx, dy) => {
        const r = await box(handle(name))
        await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
        await page.mouse.down()
        await page.mouse.move(r.x + r.width / 2 + dx, r.y + r.height / 2 + dy, { steps: 8 })
        await page.mouse.up()
      }
      await pull('side-width', 1000, 0)
      const pane = await box(page.locator('#pane-content-files'))
      assert.ok(Math.abs(pane.width - 280) < 2, 'sidebar pixel minimum')
      await pull('side-width', -1000, 0)
      const chat = await box(page.locator('[data-session-container]'))
      assert.ok(Math.abs(chat.width - 352) < 2, 'session width limits pane growth')
      await pull('main-bottom', 0, -1500)
      const shortChat = await box(page.locator('[data-session-container]'))
      assert.ok(Math.abs(shortChat.height - 320) < 2, 'session height limits pane growth')
    })

    await check('handle has a 10px hit area, delayed thin hover line, immediate focus/drag feedback', async () => {
      await seed({ files: 'focus-bottom' })
      const divider = handle('main-bottom')
      const r = await box(divider)
      assert.equal(r.height, 10)
      const opacity = () => divider.evaluate(e => Number(getComputedStyle(e, '::after').opacity))
      await page.mouse.move(r.x + 100, r.y - 30)
      await page.mouse.move(r.x + 100, r.y + 5)
      assert.equal(await opacity(), 0, 'rolling over does not immediately flash')
      await page.mouse.move(r.x + 100, r.y - 30)
      await page.waitForTimeout(180)
      assert.equal(await opacity(), 0, 'leaving cancels highlight')
      await page.mouse.move(r.x + 100, r.y + 5)
      await until(async () => await opacity() === 1, 'sustained hover highlights')
      const line = await divider.evaluate(e => parseFloat(getComputedStyle(e, '::after').height))
      assert.equal(line, 2)
      await page.mouse.move(r.x + 100, r.y - 30)
      await page.keyboard.press('Tab')
      await divider.focus()
      assert.equal(await opacity(), 1, 'keyboard focus is immediate')
      await page.keyboard.press('ArrowUp')
      const parentHeight = await divider.evaluate(e => e.parentElement.getBoundingClientRect().height)
      assert.ok(Math.abs((await box(divider)).y - r.y + parentHeight * 0.03) < 3, 'keyboard changes divider position')
      await page.locator('[data-session-container]').click({ position: { x: 10, y: 10 } })
      const moved = await box(divider)
      await page.mouse.move(moved.x + 100, moved.y + 1)
      await page.mouse.down()
      assert.equal(await divider.getAttribute('data-resizing'), 'true')
      assert.equal(await opacity(), 1, 'press feedback is immediate')
      await page.mouse.move(moved.x + 100, moved.y - 39)
      await page.mouse.up()
      assert.ok(Math.abs((await box(divider)).y - moved.y + 40) < 3, 'off-center grab does not jump')
    })
    await check('project and branch menus open above the session', async () => {
      await page.evaluate(async repo => {
        await window.agentkeeper.projects.add(`local~${repo}`)
        await document.querySelector('#app').__vue_app__._context.provides.VUE_QUERY_CLIENT.invalidateQueries()
      }, repo)
      await seed({ files: 'side-top' })
      // Only started sessions show these menus; the fixture never contacts a model.
      await page.evaluate(id => {
        document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions').getSession(id).isDraft = false
      }, id)
      for (const name of [/^Working in/, /^main$/]) {
        await page.locator('#workspace-header').getByRole('button', { name }).click()
        const menu = page.getByRole('dialog')
        await menu.waitFor()
        await menu.evaluate(e => Promise.all(e.getAnimations().map(a => a.finished)))
        const covered = await menu.evaluate(e => {
          const r = e.getBoundingClientRect()
          const points = [0.1, 0.5, 0.9].flatMap(x => [0.1, 0.5, 0.9].map(y => [r.x + r.width * x, r.y + r.height * y]))
          return points.filter(([x, y]) => !e.contains(document.elementFromPoint(x, y))).length
        })
        assert.equal(covered, 0, name + ' menu is not covered or clipped')
        await page.keyboard.press('Escape')
        await menu.waitFor({ state: 'detached' })
      }
    })

    await check('switching sessions lands on the newest message', async () => {
      await page.evaluate(() => {
        const sessions = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions')
        const code = '\n\n```ts\n' + 'export const value = (input: string) => input.split(",").map(Number)\n'.repeat(60) + '```\n'
        const table = '\n\n| a | b |\n|---|---|\n' + '| one | two |\n'.repeat(20)
        for (const id of ['local~scroll-a', 'local~scroll-b']) {
          const events = Array.from({ length: 4 }, (_, i) => ({
            uuid: id + i, parentUuid: null, timestamp: new Date(1.8e12 + i * 1000).toISOString(),
            kind: i % 2 ? 'assistant' : 'user', role: i % 2 ? 'assistant' : 'user', isMeta: false, isSidechain: false, model: null,
            parentToolUseId: null, systemSubtype: null, content: [{ type: 'text', text: i % 2 ? 'answer' + (code + table).repeat(3) : 'question' }],
          }))
          // A running session keeps its messages when another one is opened.
          sessions.sessions[id] = {
            localId: id, projectPath: null, worktreePath: null, title: id, harnessId: 'claude-code', status: 'running', events, agentEvents: { [id]: events },
            agents: [{ localId: id, isEntryPoint: true, sdkSessionId: null, harnessId: 'claude-code', roleName: null, status: 'running' }],
            error: null, currentTurnStartedAt: null, currentTurnEndedAt: null, isDraft: false, draftConfig: null, draftMessage: '', draftAttachments: [],
          }
        }
      })
      const open = id => page.evaluate(id => { location.hash = '#/sessions/' + id }, id)
      const atNewest = text => page.evaluate(id => {
        const sessions = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions')
        const list = document.querySelector('[data-conversation-transcript] > div')
        return sessions.currentLiveId === id && list.scrollTop > 1000 && list.scrollHeight - list.scrollTop - list.clientHeight < 64
      }, text)
      const settles = async (id, description) => {
        await page.waitForTimeout(3000)
        assert.ok(await atNewest(id), description)
      }
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      await open('local~scroll-a')
      await settles('local~scroll-a', 'slowly rendered messages')
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
      await page.evaluate(() => document.querySelector('[data-conversation-transcript]').dispatchEvent(new Event('conversation-find')))
      const search = page.getByRole('textbox', { name: 'Find in conversation' })
      await search.fill('question')
      await open('local~scroll-b')
      await settles('local~scroll-b', 'search left open in the previous session')
      assert.equal(await search.count(), 0, 'search closes with its session')
    })

    passed = true
    console.log('All layout UI regressions passed.')
  } catch (error) {
    if (page) await page.screenshot({ path: path.join(dir, 'failure.png') }).catch(() => {})
    console.error('Failure artifacts: ' + dir)
    throw error
  } finally {
    if (app) await app.close()
    // Keep failure artifacts; successful fixtures can be discarded.
    if (passed) fs.rmSync(dir, { recursive: true, force: true })
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
