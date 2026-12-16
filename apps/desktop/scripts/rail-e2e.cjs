// Exercises the right panel in the built app. Run from apps/desktop after `pnpm build`:
//   node scripts/rail-e2e.cjs [--shots=<dir>]
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { _electron } = require('playwright-core')
const { startFixture } = require('./browser-e2e/fixture.cjs')

const shots = process.argv.find((arg) => arg.startsWith('--shots='))?.slice(8)
const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `agentkeeper-rail-${name}-`))

async function until(check, what, ms = 10_000) {
  const deadline = Date.now() + ms
  let last
  while (Date.now() < deadline) {
    try { last = await check(); if (last) return last } catch (error) { last = error }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`timed out: ${what} (${last instanceof Error ? last.message : JSON.stringify(last)})`)
}

async function launch(profile) {
  delete process.env.ELECTRON_RENDERER_URL
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'], env: { ...process.env, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: '0' } })
  const window = await app.firstWindow()
  window.setDefaultTimeout(10_000)
  const errors = []
  window.on('pageerror', (error) => errors.push(error.message))
  await window.waitForFunction(() => document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia)
  const resize = async (width) => {
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 850), width)
    await window.waitForFunction((width) => innerWidth === width, width)
  }
  const go = (hash) => window.evaluate((hash) => { location.hash = hash }, hash)
  const draft = (projectPath) => window.evaluate((projectPath) => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions')
    .createOrFocusDraft({ projectPath, defaultModel: 'sonnet', defaultEffort: 'low', defaultUseWorktree: false, defaultHarnessId: 'claude-code' }), projectPath)
  return { app, window, errors, resize, go, draft }
}

;(async () => {
  const site = await startFixture()
  const profile = temp('profile')
  const repos = ['one', 'two'].map((name) => {
    const repo = temp(name)
    const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=Rail test', '-c', 'user.email=rail@example.com', ...args])
    git('init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(repo, `${name}.txt`), 'before\n')
    git('add', '.'); git('commit', '-q', '-m', `add ${name}`)
    fs.writeFileSync(path.join(repo, `${name}.txt`), `after ${name}\n`)
    return repo
  })
  let { app, window, errors, resize, go, draft } = await launch(profile)
  const rail = () => window.getByRole('complementary', { name: 'Right panel' })
  const toggle = () => window.getByRole('button', { name: 'Toggle right panel' })
  const separator = () => window.getByRole('separator', { name: 'Resize right panel' })
  const tab = (name) => rail().getByRole('tab', { name, exact: true })
  const box = async (locator) => { const found = await locator.boundingBox(); assert.ok(found); return found }
  const chat = () => window.locator('textarea').first()
  const check = async (name, run) => {
    try { await run(); console.log(`ok - ${name}`) } catch (error) {
      if (shots) await window.screenshot({ path: path.join(shots, 'rail-failure.png') }).catch(() => {})
      error.message = `${name}: ${error.message}`
      throw error
    }
  }
  const shoot = async (name) => { if (shots) { await new Promise((r) => setTimeout(r, 300)); await window.screenshot({ path: path.join(shots, `rail-${name}.png`) }) } }
  try {
    if (shots) fs.mkdirSync(shots, { recursive: true })
    await resize(1500)
    const [one, two] = [await draft(repos[0]), await draft(repos[1])]

    await check('each session has its own panel', async () => {
      await go(`#/sessions/${one}`)
      await toggle().click()
      await tab('Diff').click()
      await rail().getByText('after one').waitFor()
      await go(`#/sessions/${two}`)
      await rail().waitFor({ state: 'detached' })
      await toggle().click()
      await rail().getByText('two.txt').first().waitFor()
      await tab('Diff').click()
      await rail().getByText('after two').waitFor()
      const source = rail().getByLabel('Diff source')
      const commit = await until(() => source.locator('option', { hasText: 'add two' }).getAttribute('value'), 'commit listed')
      await source.selectOption(commit)
      await rail().getByText('before').waitFor()
      await go(`#/sessions/${one}`)
      await rail().getByText('after one').waitFor()
      assert.equal(await rail().getByLabel('Diff source').inputValue(), JSON.stringify({ kind: 'uncommitted' }))
      await go(`#/sessions/${two}`)
      await rail().getByText('before').waitFor()
      assert.equal(await rail().getByLabel('Diff source').inputValue(), commit)
      await shoot('split')
    })

    await check('only sessions have a panel', async () => {
      for (const route of ['#/planner', '#/settings/general']) {
        await go(route)
        await rail().waitFor({ state: 'detached' })
        assert.equal(await toggle().count(), 0, route)
      }
      await go(`#/sessions/${two}`)
      await rail().waitFor()
    })

    const dragTo = async (x) => {
      const from = await box(separator())
      await window.mouse.move(from.x + 2, 400)
      await window.mouse.down()
      await window.mouse.move(x + 3, 400, { steps: 12 }) // the grab point inside the edge
      await window.mouse.up()
      return box(rail())
    }
    await check('dragging works over a live page, and neither side gets too small', async () => {
      await window.evaluate(({ id, url }) => window.agentkeeper.browser.open({ sessionLocalId: id, projectPath: null, url }), { id: two, url: `${site.url}/` })
      await tab('Browser').click()
      const page = () => window.locator('webview.shown')
      await until(async () => (await page().count()) === 1, 'page shown')
      const before = await box(rail())
      const wider = await dragTo(before.x - 100)
      assert.ok(Math.abs(wider.width - before.width - 100) <= 2, `${before.width} -> ${wider.width}`)
      // Rightward, the pointer runs across the page itself.
      const narrower = await dragTo(before.x + 80)
      assert.ok(Math.abs(narrower.width - before.width + 80) <= 2, `${before.width} -> ${narrower.width}`)
      const pane = await box(window.locator('[data-browser-page]'))
      const shown = await box(page())
      for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(pane[key] - shown[key]) <= 1, `${key}: pane ${pane[key]}, page ${shown[key]}`)
      const space = await box(window.locator('[data-rail-space]'))
      const widest = await dragTo(10)
      assert.ok(Math.abs(space.width - widest.width - 352) <= 1, `chat is ${space.width - widest.width}px`)
      assert.ok((await box(chat())).width > 200)
      await shoot('widest')
      assert.ok(Math.abs((await dragTo(space.x + space.width - 5)).width - 288) <= 1)
    })

    await check('the keyboard and a double click resize it too', async () => {
      const before = await box(rail())
      await separator().focus()
      for (let i = 0; i < 5; i++) await window.keyboard.press('ArrowLeft')
      const after = await box(rail())
      assert.ok(after.width > before.width + 50, `${before.width} -> ${after.width}`)
      await separator().dblclick()
      const space = await box(window.locator('[data-rail-space]'))
      assert.ok(Math.abs((await box(rail())).width / space.width - 0.42) < 0.01)
    })

    await check('a narrow window lays the panel over the chat', async () => {
      const wide = await box(chat())
      await resize(950)
      const space = await box(window.locator('[data-rail-space]'))
      const over = await box(rail())
      assert.ok(over.x > space.x + 40 && Math.abs(over.x + over.width - space.x - space.width) <= 1)
      assert.ok((await box(chat())).width > 300, 'the chat keeps its width underneath')
      assert.equal(await separator().count(), 0)
      const page = await box(window.locator('webview.shown'))
      assert.ok(page.x >= over.x && page.width > 100)
      await shoot('narrow')
      await tab('Browser').focus()
      await window.keyboard.press('Escape')
      await rail().waitFor({ state: 'detached' })
      await toggle().click()
      await window.mouse.click(space.x + 15, 400)
      await rail().waitFor({ state: 'detached' })
      await toggle().click()
      await resize(1500)
      assert.ok(Math.abs((await box(chat())).width - wide.width) <= 1)
      await tab('Browser').focus()
      await window.keyboard.press('Escape')
      assert.equal(await rail().count(), 1, 'Escape leaves the split layout alone')
    })

    await check('the terminal can be resized across a page', async () => {
      const terminal = () => window.getByRole('button', { name: 'Toggle terminal' })
      await terminal().click()
      const handle = window.locator('.cursor-ns-resize')
      const from = await box(handle)
      const page = await box(window.locator('webview.shown'))
      const x = page.x + page.width / 2
      await chat().focus()
      await window.mouse.move(x, from.y + 2)
      await window.mouse.down()
      await window.mouse.move(x, from.y - 148, { steps: 12 })
      await window.mouse.up()
      assert.ok(Math.abs(from.y - (await box(handle)).y - 150) <= 3)
      await terminal().click()
      await window.evaluate(() => { const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('terminal'); for (const tab of [...store.tabs]) { if (tab.ptyId) window.agentkeeper.terminal.kill(tab.ptyId); store.removeTab(tab.key) } })
    })

    await check('a new terminal starts where the session works', async () => {
      const worktree = fs.realpathSync(temp('worktree'))
      await window.evaluate(({ id, worktree }) => { document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions').getSession(id).worktreePath = worktree }, { id: one, worktree })
      await go(`#/sessions/${one}`)
      await window.getByRole('button', { name: 'Toggle terminal' }).click()
      const pty = await until(() => window.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('terminal').tabs[0]?.ptyId), 'terminal started')
      await window.evaluate((pty) => window.agentkeeper.terminal.sendInput(pty, 'pwd\r'), pty)
      await until(async () => (await window.evaluate((pty) => window.agentkeeper.terminal.attach(pty), pty)).replace(/\s/g, '').includes(worktree), 'terminal is in the worktree')
      fs.rmSync(worktree, { recursive: true, force: true })
    })

    await check('files open from the tree, the transcript, and diffs, and closing goes back', async () => {
      const repo = repos[0]
      const body = (edit) => Array.from({ length: 400 }, (_, i) => `export const value${i + 1} = ${i === 199 ? edit : i}`).join('\n') + '\n'
      fs.mkdirSync(path.join(repo, 'src'))
      fs.writeFileSync(path.join(repo, 'src', 'long file.ts'), body('"first"'))
      fs.writeFileSync(path.join(repo, 'src', 'long.ts'), body('"first"'))
      fs.writeFileSync(path.join(repo, 'src', 'image.bin'), Buffer.from([1, 0, 2]))
      fs.symlinkSync(path.join(repos[1], 'two.txt'), path.join(repo, 'src', 'outside.txt'))
      await window.evaluate((repo) => window.agentkeeper.projects.add(repo), repo)
      const text = [
        'See `src/long.ts:200`, [the bundle](src/image.bin), `event.key`, `/etc/hosts.txt`, `src/gone.ts`, `src/outside.txt`,',
        'and [`src/long.ts`](https://example.com/x).',
      ].join(' ')
      await window.evaluate(({ id, text, repo }) => {
        const session = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions').getSession(id)
        const event = (uuid, role, content) => ({ uuid, parentUuid: null, timestamp: new Date().toISOString(), kind: role, role, isMeta: false, isSidechain: false, model: null, content, parentToolUseId: null, systemSubtype: null })
        const events = [
          event('u', 'user', [{ type: 'text', text: 'hi' }]),
          event('t', 'assistant', [{ type: 'tool_use', id: 'read', name: 'Read', input: { file_path: `${repo}/src/long file.ts`, offset: 300 } }]),
          event('r', 'user', [{ type: 'tool_result', tool_use_id: 'read', content: 'ok' }]),
          event('a', 'assistant', [{ type: 'text', text }]),
        ]
        session.worktreePath = null
        session.isDraft = false
        session.events = events
        session.agentEvents = { [id]: events }
      }, { id: one, text, repo })
      await window.getByRole('button', { name: 'Toggle terminal' }).click()
      await resize(1500)
      await go(`#/sessions/${one}`)
      const line = (n) => rail().locator(`[data-line="${n}"]`)
      // By text: the prose styles put backticks around code, which join its accessible name.
      const link = (name) => window.getByRole('link').filter({ has: window.getByText(name, { exact: true }) }).or(window.getByRole('link').and(window.getByText(name, { exact: true })))
      const close = (name) => rail().getByRole('button', { name: `Close ${name}`, exact: true }).click()
      const selected = (name) => until(async () => (await tab(name).getAttribute('data-state')) === 'active', `${name} selected`)

      await rail().waitFor()
      await tab('Files').click()
      await rail().getByRole('button', { name: 'src', exact: true }).click()
      await rail().getByRole('button', { name: 'long.ts', exact: true }).click()
      await line(1).locator('span[style*="--shiki-token"]').first().waitFor()
      await shoot('file')
      await close('src/long.ts')
      await selected('Files')
      await rail().getByRole('button', { name: 'long.ts', exact: true }).waitFor() // src is still expanded

      await toggle().click()
      await rail().waitFor({ state: 'detached' })
      for (const name of ['event.key', '/etc/hosts.txt']) assert.equal(await link(name).count(), 0, name)
      assert.equal(await link('src/long.ts').getAttribute('href'), 'https://example.com/x')
      await link('src/long.ts:200').click()
      await until(() => line(200).isVisible(), 'line 200 shown')
      assert.equal(await line(200).getAttribute('aria-current'), 'true')
      const [row, pane] = [await box(line(200)), await box(rail())]
      assert.ok(row.y > pane.y + 100 && row.y < pane.y + pane.height - 100, `line 200 at ${row.y}`)
      await shoot('line')
      fs.writeFileSync(path.join(repo, 'src', 'long.ts'), body('"second"'))
      await line(200).getByText('second').waitFor()
      assert.ok(Math.abs((await box(line(200))).y - row.y) < 2, 'an edit does not move the view')

      await link('the bundle').click()
      await rail().getByText('Binary file').waitFor()
      await link('src/gone.ts').click()
      await rail().getByText('File not found: src/gone.ts').waitFor()
      await link('src/outside.txt').click()
      await rail().getByText('Only files in a registered project').waitFor()
      assert.equal(await rail().getByText('after two').count(), 0)
      for (const name of ['src/outside.txt', 'src/gone.ts', 'src/image.bin']) await close(name)
      await selected('long.ts')
      await window.keyboard.press('ControlOrMeta+w')
      await rail().waitFor({ state: 'detached' })

      await window.getByRole('button', { name: /^Worked/ }).click()
      await link(`${repo}/src/long file.ts`).click()
      await until(() => line(300).isVisible(), 'line 300 shown')
      await shoot('tool-row')
      await close('src/long file.ts')

      await toggle().click()
      await tab('Git Changes').click()
      await rail().getByRole('button', { name: 'long.ts' }).click()
      await selected('Diff')
      const header = rail().getByRole('button', { name: 'Open file: src/long.ts', exact: true })
      await header.waitFor()
      assert.equal(await rail().getByLabel('Diff source').inputValue(), JSON.stringify({ kind: 'uncommitted' }))
      await shoot('diff-header')
      const before = await box(header)
      await header.click()
      await line(1).waitFor()
      await close('src/long.ts')
      await selected('Diff')
      assert.ok(Math.abs((await box(header)).y - before.y) < 2, 'the diff keeps its place')
    })

    await check('shortcuts work in the app and in a page', async () => {
      const selected = (name) => until(async () => (await tab(name).getAttribute('data-state')) === 'active', `${name} selected`)
      const sidebar = () => window.locator('[data-slot="sidebar"], [data-sidebar="sidebar"]').first().boundingBox()
      await chat().focus()
      const width = (await sidebar())?.width
      await window.keyboard.press('ControlOrMeta+Shift+B')
      await rail().waitFor({ state: 'detached' })
      await window.keyboard.press('ControlOrMeta+Shift+E')
      await selected('Files')
      await window.keyboard.press('ControlOrMeta+Shift+D')
      await selected('Diff')
      assert.equal((await sidebar())?.width, width, 'the left sidebar is left alone')
      await window.evaluate(({ id, url }) => window.agentkeeper.browser.open({ sessionLocalId: id, projectPath: null, url }), { id: one, url: `${site.url}/` })
      const press = async (key, modifiers) => {
        await tab('Browser').click()
        await until(async () => (await window.locator('webview.shown').count()) === 1, 'page shown')
        await app.evaluate(({ webContents }, { key, modifiers, url }) => {
          const page = webContents.getAllWebContents().find((contents) => contents.getType() === 'webview' && contents.getURL() === url && !contents.isDestroyed())
          page.focus()
          page.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers })
          page.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers })
        }, { key, modifiers: [process.platform === 'darwin' ? 'meta' : 'control', ...modifiers], url: `${site.url}/` })
      }
      const pages = () => window.evaluate((id) => window.agentkeeper.browser.list(id).then((tabs) => tabs.length), one)
      await until(async () => (await pages()) === 1, 'page opened')
      // The other session has the same address open; its page must not be the one that gets the keys.
      await window.evaluate((id) => window.agentkeeper.browser.list(id).then((tabs) => Promise.all(tabs.map((tab) => window.agentkeeper.browser.close(tab.id)))), two)
      await press('D', ['shift'])
      await selected('Diff')
      await press('W', [])
      await until(async () => (await pages()) === 0, 'page closed')
      assert.equal(await rail().count(), 1)
      await window.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('rightPanel').openFile('src/long.ts', 5))
    })

    await check('a restart keeps the width and what each session had open', async () => {
      await window.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('rightPanel').setWidth(0.5))
      const saved = await window.evaluate(() => localStorage.getItem('agentkeeper.ui.rails'))
      assert.deepEqual(errors, [])
      await new Promise((resolve) => setTimeout(resolve, 500))
      await app.close()
      ;({ app, window, errors, resize, go, draft } = await launch(profile))
      assert.equal(await window.evaluate(() => localStorage.getItem('agentkeeper.ui.rails')), saved)
      assert.equal(await window.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('rightPanel').width), 0.5)
    })
    assert.deepEqual(errors, [])
  } finally {
    await app.close().catch(() => {})
    site.close()
    for (const dir of [profile, ...repos]) fs.rmSync(dir, { recursive: true, force: true })
  }
})().catch((error) => { console.error(error); process.exitCode = 1 })
