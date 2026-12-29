// Exercises the right panel in the built app. Run from apps/desktop after `pnpm build`:
//   node scripts/rail-e2e.cjs [--shots=<dir>]
require('./background.cjs')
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

// The renderer names sessions and paths together with the runtime they belong to.
const ref = (path) => `local~${path}`

async function launch(profile) {
  delete process.env.ELECTRON_RENDERER_URL
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'], env: { ...process.env, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: '0' } })
  const window = await app.firstWindow({ timeout: 20_000 })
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
    .createOrFocusDraft({ runtimeId: 'local', projectPath, defaultModel: 'sonnet', defaultEffort: 'low', defaultUseWorktree: false, defaultHarnessId: 'claude-code' }), projectPath)
  return { app, window, errors, resize, go, draft }
}

;(async () => {
  const site = await startFixture()
  const profile = temp('profile')
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ harnessUpdateChecks: false }))
  const plugin = temp('plugin')
  const repos = ['one', 'two', 'auto'].map((name) => {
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
    const [one, two] = [await draft(ref(repos[0])), await draft(ref(repos[1]))]

    await check('the first main-agent edit opens Diff and plugin tabs follow their lifecycle', async () => {
      const id = await draft(ref(repos[2]))
      await go(`#/sessions/${id}`)
      await window.waitForFunction((id) => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('rightPanel')?.sessionId === id, id)
      const finishTool = async (tool, failed = false, parent) => {
        const uuid = `${tool}-${failed}-${parent ?? 'main'}`
        await app.evaluate(({ BrowserWindow }, { id, tool, uuid, failed, parent }) => {
          const send = (type, uuid, content) => BrowserWindow.getAllWindows()[0].webContents.send('session:event', {
            sessionId: id, message: { type, uuid, parent_tool_use_id: parent, message: { content } },
          })
          send('assistant', `${uuid}-call`, [{ type: 'tool_use', id: uuid, name: tool, input: { file_path: 'auto.txt' } }])
          send('user', uuid, [{ type: 'tool_result', tool_use_id: uuid, is_error: failed, content: 'finished' }])
        }, { id, tool, uuid, failed, parent })
        await window.waitForFunction(({ id, uuid }) => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
          .get('sessions').getSession(id).events.some(event => event.uuid === uuid), { id, uuid })
      }

      await finishTool('Bash')
      await finishTool('Edit', true)
      await finishTool('Edit', false, 'subagent')
      assert.equal(await rail().count(), 0)
      await finishTool('Edit')
      await rail().getByText('after auto').waitFor()
      assert.equal(await tab('Diff').getAttribute('aria-selected'), 'true')
      await toggle().click()
      await finishTool('Write')
      assert.equal(await rail().count(), 0)

      await toggle().click()
      fs.writeFileSync(path.join(plugin, 'manifest.json'), JSON.stringify({
        schema_version: 1, id: 'rail-fixture', name: 'Rail fixture', version: '1.0.0',
        entry: 'plugin.js', permissions: ['ui'], renderer: { entry: 'renderer.js', views: ['checks'] },
      }))
      fs.writeFileSync(path.join(plugin, 'plugin.js'), `globalThis.AgentKeeperPluginModule = { default: {
        activate(ctx) {
          ctx.ui.contribute('session.detail.tabs', { id: 'invalid', label: 'Invalid view', view: 'undeclared' })
          ctx.ui.contribute('session.detail.tabs', { id: 'checks', label: 'Session checks', view: 'checks' })
        }
      } }`)
      fs.writeFileSync(path.join(plugin, 'renderer.js'), `document.getElementById('app').textContent =
        window.agentkeeperPlugin.viewId + ' for ' + window.agentkeeperPlugin.sessionId`)
      await window.evaluate(async (dir) => {
        await window.agentkeeper.plugins.setDeveloperMode(true)
        const pending = await window.agentkeeper.plugins.loadDev(dir)
        await window.agentkeeper.plugins.confirmAkpInstall(pending.token)
      }, plugin)
      await tab('Session checks').click()
      const iframe = rail().locator('iframe')
      assert.equal(await iframe.getAttribute('sandbox'), 'allow-scripts')
      await iframe.contentFrame().getByText(`checks for ${id}`, { exact: true }).waitFor()
      assert.equal(await tab('Invalid view').count(), 0)
      await rail().getByRole('button', { name: 'Close Session checks' }).click()
      await iframe.waitFor({ state: 'detached' })
      await rail().getByRole('button', { name: 'Reopen plugin tabs' }).click()
      await window.getByRole('menuitem', { name: 'Session checks' }).click()
      await iframe.contentFrame().getByText(`checks for ${id}`, { exact: true }).waitFor()
      await window.evaluate(() => window.agentkeeper.plugins.unloadDev('rail-fixture'))
      await tab('Session checks').waitFor({ state: 'detached' })
      await iframe.waitFor({ state: 'detached' })
      assert.equal(await tab('Files').getAttribute('aria-selected'), 'true')
    })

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
      await window.evaluate(({ id, worktree }) => { document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions').getSession(id).worktreePath = worktree }, { id: one, worktree: ref(worktree) })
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
      await window.evaluate((repo) => window.agentkeeper.projects.add(repo), ref(repo))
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
        await until(() => app.evaluate(({ webContents }, url) => webContents.getAllWebContents().some((contents) => contents.getType() === 'webview' && contents.getURL() === url), `${site.url}/`), 'page loaded')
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

    const pinia = (name, run, arg) => window.evaluate(([name, run, arg]) => new Function('store', 'arg', `return (${run})(store, arg)`)(document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get(name), arg), [name, run.toString(), arg])
    const floating = () => window.getByRole('region', { name: 'Session chat' })
    const focusButton = () => rail().getByRole('button', { name: 'Focus layout' })
    const collapse = () => floating().getByRole('button', { name: 'Collapse chat' })
    const bar = () => floating().locator('button[data-chat-handle]')
    const settledBox = async () => {
      await until(() => floating().evaluate((chat) => chat.getAnimations().length === 0 && !chat.style.transform), 'chat at rest')
      return box(floating())
    }
    const space = () => box(window.locator('[data-rail-space]'))
    const corner = async () => {
      const [chat, around] = [await settledBox(), await space()]
      return `${chat.y - around.y < around.y + around.height - chat.y - chat.height ? 'top' : 'bottom'} ${chat.x - around.x < around.x + around.width - chat.x - chat.width ? 'left' : 'right'}`
    }
    const dragChat = async (dx, dy, { release = true } = {}) => {
      const from = await settledBox()
      const [x, y] = [from.x + 60, from.y + 20]
      await window.mouse.move(x, y)
      await window.mouse.down()
      await window.mouse.move(x + dx, y + dy, { steps: 10 })
      if (release) await window.mouse.up()
    }

    await check('agents open beside the chat, live, and from each other', async () => {
      await pinia('sessions', (store, id) => {
        const session = store.getSession(id)
        const event = (uuid, role, content, extra) => ({ uuid, parentUuid: null, timestamp: new Date().toISOString(), kind: role, role, isMeta: false, isSidechain: false, model: null, content, parentToolUseId: null, systemSubtype: null, ...extra })
        const text = (text) => [{ type: 'text', text }]
        const inside = (parentToolUseId) => ({ isSidechain: true, parentToolUseId })
        const brief = { kind: 'system', role: 'system', systemSubtype: 'delegated-task' }
        const main = [
          event('m1', 'user', text('hand it out')),
          event('m2', 'assistant', [{ type: 'tool_use', id: 'explore', name: 'Agent', input: { description: 'Explore the repo', prompt: 'look' } }]),
          event('s1', 'user', text('Look around the repo'), { ...inside('explore'), ...brief }),
          event('s2', 'assistant', text('Subagent words'), inside('explore')),
          event('s3', 'assistant', [{ type: 'tool_use', id: 'nested', name: 'Agent', input: { description: 'Count the files' } }], inside('explore')),
          event('s4', 'assistant', text('Nested words'), inside('nested')),
          event('m3', 'assistant', text('Now the team')),
          event('m4', 'assistant', [{ type: 'tool_use', id: 'send', name: 'mcp__agentkeeper__send_messages', input: { messages: [{ to: 'developer', content: 'Build the thing' }, { to: 'reviewer', content: 'Review it' }] } }]),
        ]
        const agent = (localId, roleId, roleName, roleInstanceIndex) => ({ localId, sessionLocalId: id, sdkSessionId: null, harnessId: 'claude-code', roleId, roleName, roleInstanceIndex, initialPrompt: '', isEntryPoint: localId === id, status: 'running', startedAt: 0, lastActivityAt: 0 })
        session.status = 'running'
        session.agents = [agent(id, 'planner', 'Planner', 1), agent('dev1', 'developer', 'Developer', 1), agent('dev2', 'developer', 'Developer', 2), agent('rev', 'reviewer', 'Reviewer', 1)]
        session.events = main
        session.agentEvents = { [id]: main, dev1: [], dev2: [event('d1', 'system', text('[message from peer] Build the thing'), brief), event('d2', 'assistant', text('Building it'))], rev: [] }
      }, one)
      const pane = (name) => rail().getByRole('region', { name, exact: true })
      const main = window.locator('.pane')
      const agentLink = (scope, name) => scope.getByRole('button', { name, exact: true })
      await agentLink(main, 'Explore the repo').waitFor()
      assert.equal(await main.getByText('Subagent words').count(), 0, 'its work is not in the chat')
      await toggle().click()
      await rail().waitFor({ state: 'detached' })
      await agentLink(main, 'Explore the repo').click()
      await pane('Explore the repo').getByText('Subagent words', { exact: true }).waitFor()
      await pane('Explore the repo').getByText('Look around the repo').waitFor()
      const [opened, panel] = [await box(tab('Explore the repo')), await box(rail())]
      assert.ok(opened.x + opened.width <= panel.x + panel.width, 'its tab is in view')
      assert.equal(await rail().getByText('Nested words').count(), 0)
      await shoot('subagent')
      await agentLink(pane('Explore the repo'), 'Count the files').click()
      await pane('Count the files').getByText('Nested words', { exact: true }).waitFor()
      await window.keyboard.press('ControlOrMeta+w')
      await pane('Explore the repo').waitFor()

      assert.equal(await agentLink(main, 'Reviewer 1').count(), 1)
      assert.equal(await agentLink(main, 'Developer 1').count(), 0, 'only the developer that got the message')
      await agentLink(main, 'Developer 2').click()
      await pane('Developer 2').getByText('Building it', { exact: true }).waitFor()
      await pinia('sessions', (store, id) => {
        const { agentEvents } = store.getSession(id)
        for (let i = 0; i < 40; i++) agentEvents.dev2.push({ ...agentEvents.dev2[1], uuid: `more${i}`, content: [{ type: 'text', text: `step ${i}` }] })
      }, one)
      const inView = (what) => until(async () => {
        const [line, panel] = [await pane('Developer 2').getByText('step 39', { exact: true }).last().boundingBox(), await box(rail())]
        return line && line.y > panel.y && line.y + line.height <= panel.y + panel.height
      }, what)
      await inView('it follows new work')
      await pinia('sessions', (store, id) => { store.getSession(id).agentEvents.dev2.at(-1).content[0].text = `${'growing '.repeat(400)}\n\nstep 39` }, one)
      await inView('it follows a message being written')
      await tab('Files').click()
      await tab('Developer 2').click()
      await inView('it keeps its place')
      await shoot('teammate')
      await rail().getByRole('button', { name: 'Close Developer 2' }).click()
      await rail().getByRole('button', { name: 'Close Explore the repo' }).click()
      await toggle().click()
      await pinia('sessions', (store, id) => { store.getSession(id).agents.splice(1) }, one)
    })

    await check('the focus layout keeps the draft, the scroll position, and a streaming turn', async () => {
      await pinia('sessions', (store, id) => {
        const session = store.getSession(id)
        const event = (uuid, role, text) => ({ uuid, parentUuid: null, timestamp: new Date().toISOString(), kind: role, role, isMeta: false, isSidechain: false, model: null, content: [{ type: 'text', text }], parentToolUseId: null, systemSubtype: null })
        const events = Array.from({ length: 40 }, (_, i) => [event(`q${i}`, 'user', `question ${i}`), event(`a${i}`, 'assistant', `answer ${i} ${'some words that wrap '.repeat(20)}`)]).flat()
        events.push(event('last', 'user', 'go'), event('live', 'assistant', 'tick0'))
        session.title = 'Fix the panel'
        session.status = 'running'
        session.events = events
        session.agentEvents = { [id]: events }
        let n = 0
        window.streaming = setInterval(() => {
          const block = session.agentEvents[id].at(-1).content[0]
          block.text = `tick${++n}`
          window.ticks = n
        }, 30)
      }, one)
      await tab('Files').click()
      await chat().fill('an unsent draft')
      await window.evaluate(() => { document.querySelector('textarea').sameElement = true })
      const intact = async (what) => {
        assert.equal(await chat().inputValue(), 'an unsent draft', what)
        assert.equal(await window.evaluate(() => document.querySelector('textarea').sameElement), true, `${what}: remounted`)
        const tick = await window.evaluate(() => window.ticks)
        await until(() => window.evaluate((tick) => Number(/tick(\d+)/.exec(document.querySelector('.pane').textContent)?.[1]) > tick + 3, tick), `${what}: still streaming`)
      }
      const transcript = await box(window.locator('.pane'))
      const wheel = async (by) => {
        await window.mouse.move(transcript.x + 200, transcript.y + 250)
        await window.mouse.wheel(0, by)
        await new Promise((resolve) => setTimeout(resolve, 400))
      }
      for (let i = 0; i < 3; i++) await wheel(20_000)
      const before = await box(rail())
      await intact('before')
      await focusButton().click()
      await intact('toggled')
      const [chatBox, around] = [await settledBox(), await space()]
      assert.equal(Math.round(chatBox.width), 384)
      assert.equal(await corner(), 'bottom right')
      assert.ok(Math.abs((await box(rail())).width - around.width) <= 1)
      const atEnd = () => until(() => floating().getByText(/^tick\d+$/).last().evaluate((el, limit) => el.getBoundingClientRect().bottom <= limit + 2, around.y + around.height), 'the newest text is in view')
      await atEnd()
      await shoot('focus')
      await dragChat(-300, 0)
      assert.equal(await corner(), 'bottom left')
      await intact('moved')
      await collapse().click()
      assert.equal(Math.round((await settledBox()).height), 40)
      assert.equal(await bar().evaluate((el) => document.activeElement === el), true)
      await intact('collapsed')
      await shoot('collapsed')
      await bar().click()
      assert.ok((await settledBox()).height > 300)
      assert.equal(await chat().evaluate((el) => document.activeElement === el), true)
      await intact('expanded')
      await atEnd()
      await focusButton().click()
      await floating().waitFor({ state: 'detached' })
      await intact('split again')
      assert.ok(Math.abs((await box(rail())).width - before.width) <= 1, 'the panel gets its width back')

      await window.evaluate(() => clearInterval(window.streaming))
      const topMessage = () => window.evaluate(() => {
        const list = [...document.querySelectorAll('.pane *')].find((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > 3000)
        const { left, top, width } = list.getBoundingClientRect()
        return [...list.querySelectorAll('p')].filter((p) => p.getBoundingClientRect().bottom > top).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0]?.textContent.trim().split(' ').slice(0, 2).join(' ')
      })
      await wheel(-4000)
      const reading = await topMessage()
      for (const layout of ['focus', 'split']) {
        await focusButton().click()
        await until(async () => (await topMessage()) === reading, `${layout}: still at "${reading}"`)
      }
    })

    await check('the floating chat snaps, springs back, and resizes', async () => {
      await pinia('rightPanel', (store) => store.placeChat({ side: 'right', edge: 'bottom', height: 0.65 }))
      await window.keyboard.press('ControlOrMeta+Shift+F')
      const rest = await settledBox()
      await dragChat(-60, -30)
      assert.deepEqual(await settledBox(), rest, 'springs back')
      await dragChat(-120, -2000, { release: false })
      const [held, around] = [await box(floating()), await space()]
      assert.ok(Math.abs(held.y - around.y - 12) <= 1 && Math.abs(rest.x - held.x - 120) <= 1, 'stays inside while dragged')
      await window.mouse.up()
      assert.equal(await corner(), 'top left')
      await dragChat(300, 150)
      assert.equal(await corner(), 'bottom right')

      const dragEdge = async (to) => {
        const edge = await box(floating().getByRole('separator', { name: 'Resize chat' }))
        await window.mouse.move(edge.x + 100, edge.y + 2)
        await window.mouse.down()
        await window.mouse.move(edge.x + 100, to + 2, { steps: 8 })
        await window.mouse.up()
        return settledBox()
      }
      const taller = await dragEdge(rest.y - 50)
      assert.ok(Math.abs(taller.height - rest.height - 50) <= 2, `${rest.height} -> ${taller.height}`)
      assert.ok(Math.abs((await dragEdge(around.y + around.height)).height - 320) <= 1, 'keeps a usable height')
      await chat().fill('/')
      await shoot('short')
      const list = await box(floating().getByText('navigate').first())
      assert.ok(list.y > around.y, 'the command list is inside the chat')
      await chat().fill(Array.from({ length: 30 }, () => 'a long draft').join('\n'))
      const [send, short] = [await box(floating().getByRole('button', { name: 'Browse commands' })), await box(floating())]
      assert.ok(send.y + send.height <= short.y + short.height, 'a long draft leaves the buttons in view')
      await chat().fill('an unsent draft')
      assert.ok(Math.abs((await dragEdge(0)).height - around.height + 24) <= 1, 'fills the height')
      await dragChat(-300, 400)
      assert.equal((await settledBox()).x < around.x + 100, true)
      await resize(1300)
      assert.ok(Math.abs((await settledBox()).height - (await space()).height + 24) <= 1)
      await resize(1500)
      await floating().getByRole('separator', { name: 'Resize chat' }).focus()
      for (let i = 0; i < 8; i++) await window.keyboard.press('ArrowDown')
      assert.ok((await settledBox()).height < around.height - 150)
    })

    await check('its menu moves it, and pickers are reachable and not cut off', async () => {
      const menu = async (item) => {
        await floating().getByRole('button', { name: 'Session actions' }).click()
        await floating().getByRole('button', { name: item, exact: true }).click()
      }
      await menu('Move to right')
      assert.equal(await corner(), 'bottom right')
      await menu('Move to top')
      assert.equal(await corner(), 'top right')
      await menu('Move to bottom')
      const outer = await settledBox()
      const pickers = floating().locator('button[aria-haspopup]')
      const inView = async (button) => {
        const found = await box(button)
        assert.ok(found.x >= outer.x && found.x + found.width <= outer.x + outer.width && found.y + found.height <= outer.y + outer.height, await button.innerText())
      }
      for (const button of await pickers.all()) await inView(button)
      // What is drawn at a popover's corners is the popover, so nothing clips or covers it.
      const uncovered = async (popover) => {
        const open = await box(popover)
        assert.ok(open.width > 300)
        for (const [x, y] of [[open.x + 8, open.y + 8], [open.x + open.width - 8, open.y + open.height - 8]]) {
          assert.equal(await popover.evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x, y)), [x, y]), true, `${x},${y}`)
        }
      }
      const popovers = window.locator('[data-reka-popper-content-wrapper]')
      await floating().locator('textarea').locator('xpath=following-sibling::div[1]').locator('button[aria-haspopup="dialog"]').click()
      const language = window.getByRole('button', { name: /^Reply language/ })
      await language.waitFor()
      await uncovered(popovers.last())
      await shoot('model-menu')
      await language.click()
      await until(async () => await popovers.count() === 2, 'the language picker opens over the menu')
      await uncovered(popovers.last())
      await shoot('picker')
      await window.keyboard.press('Escape')
      await until(async () => await popovers.count() === 1, 'Escape closes only the language picker')
      await window.keyboard.press('Escape')
      await until(async () => await popovers.count() === 0, 'Escape closes the menu')
      await floating().getByRole('button', { name: 'Details', exact: true }).click()
      await window.keyboard.press('Escape')
    })

    await check('the bar tells a click from a drag and stands out for an approval', async () => {
      await collapse().click()
      await dragChat(-300, -300)
      assert.equal(await corner(), 'top left')
      assert.equal(await bar().count(), 1, 'a drag does not expand it')
      const approvals = (pending) => window.evaluate(({ id, pending }) => {
        const provides = document.querySelector('#app').__vue_app__._context.provides
        provides.VUE_QUERY_CLIENT.setQueryData(['approvals', 'pending'], pending ? [{ id: 'x', sessionLocalId: id, agentLocalId: id, agentLabel: null, status: 'pending', request: { id: 'x', kind: 'command', title: 'Run a command', command: 'ls\n'.repeat(60), options: [{ id: 'ok', label: 'Allow it', decision: 'allow', scope: 'once' }] } }] : [])
      }, { id: one, pending })
      await approvals(true)
      await bar().getByText('Awaiting approval').waitFor()
      assert.equal(await bar().count(), 1, 'it does not expand by itself')
      await shoot('approval-bar')
      await pinia('rightPanel', (store) => store.placeChat({ height: 0.1 }))
      await bar().click()
      const allow = floating().getByRole('button', { name: 'Allow it' })
      await allow.scrollIntoViewIfNeeded()
      const [button, outer] = [await box(allow), await settledBox()]
      assert.ok(button.y + button.height <= outer.y + outer.height, 'the answer can be reached in a short chat')
      await shoot('approval')
      await approvals(false)
      await pinia('rightPanel', (store) => store.placeChat({ height: 0.65 }))
    })

    await check('it floats over a live page and drags across it', async () => {
      await pinia('rightPanel', (store) => store.placeChat({ side: 'right', edge: 'bottom' }))
      const opened = await window.evaluate(({ id, url }) => window.agentkeeper.browser.open({ sessionLocalId: id, projectPath: null, url }), { id: one, url: `${site.url}/` })
      await pinia('rightPanel', (store, [id, tab]) => { store.browserTabs[id] = tab }, [one, opened.id])
      await tab('Browser').click()
      await until(async () => (await window.locator('webview.shown').count()) === 1, 'page shown')
      const over = await settledBox()
      assert.equal(await floating().evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x, y)), [over.x + 190, over.y + 100]), true)
      await shoot('page')
      await dragChat(-500, 0)
      assert.equal(await corner(), 'bottom left')
    })

    await check('reduced motion snaps at once, and a narrow window still fits the chat', async () => {
      await window.emulateMedia({ reducedMotion: 'reduce' })
      await dragChat(500, 0)
      assert.equal(await floating().evaluate((el) => el.getAnimations().length), 0)
      assert.equal(await corner(), 'bottom right')
      await window.emulateMedia({ reducedMotion: null })
      await resize(950)
      const [chatBox, around, panel] = [await settledBox(), await space(), await box(rail())]
      assert.ok(chatBox.x >= around.x && chatBox.x + chatBox.width <= around.x + around.width)
      assert.ok(Math.abs(panel.width - around.width) <= 1)
      await shoot('focus-narrow')
      await resize(1500)
      await toggle().click()
      await floating().waitFor({ state: 'detached' })
      assert.ok((await box(chat())).width > 600, 'closing the panel gives the chat everything')
      await toggle().click()
      await floating().waitFor()
      await go(`#/sessions/${two}`)
      await floating().waitFor({ state: 'detached' })
      await focusButton().click()
      const draft = await settledBox()
      const worktree = await box(floating().getByText('Worktree', { exact: true }).last())
      assert.ok(worktree.x + worktree.width <= draft.x + draft.width, 'a new session can be set up in the narrow column')
      await shoot('draft')
      await focusButton().click()
      await go(`#/sessions/${one}`)
      await floating().waitFor()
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
    for (const dir of [profile, plugin, ...repos]) fs.rmSync(dir, { recursive: true, force: true })
  }
})().catch((error) => { console.error(error); process.exitCode = 1 })
