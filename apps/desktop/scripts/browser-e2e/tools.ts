// Runs inside Electron's main process against the real modules. Built by run.cjs.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, nativeImage } from 'electron'
import { approvalBroker } from '../../src/main/approvals'
import { browserHost, closeSessionTabs } from '../../src/main/browser'
import { decodeFrame, encodeFrame } from '@agentkeeper/runtime'
import { configureBackgroundMode, revealWindow } from '../../src/main/background-mode'
import { runBrowserTool } from '../../src/main/browser-tools'
import { buildBrowserAgentTools } from '../../src/main/runtime/browser-agent-tools'
import type { BrowserToolRequest } from '../../src/shared/browser-tools'
import { initDb } from '../../src/main/db/index'
import { createFocusKeeper } from '../../src/renderer/src/lib/agentFocus'
import * as registry from '../../src/main/session-registry'

const site = process.env.FIXTURE_URL!
const profile = process.env.FIXTURE_PROFILE!
const shots = process.env.FIXTURE_SHOTS

function register(localId: string): void {
  const now = Date.now()
  const common = { localId, harnessId: 'claude-code', initialPrompt: '', model: null, status: 'idle' as const, startedAt: now, lastActivityAt: now }
  registry.registerSession({
    ...common, projectPath: profile, worktreePath: null, branch: null, effort: null, permissionMode: 'bypassPermissions', agencyName: null, agencyId: null,
    agencyScope: null, title: null, workItem: null, lastUserMessageAt: null, planState: null, responseLanguage: 'en',
  } as Parameters<typeof registry.registerSession>[0])
  // Approvals reference the agent's row.
  registry.registerAgent({ ...common, sessionLocalId: localId, isEntryPoint: true } as Parameters<typeof registry.registerAgent>[0])
}

function toolsFor(session: string) {
  // Requests and results take the same encoding they get on the runtime socket.
  const overTheWire = async (request: BrowserToolRequest) => decodeFrame(encodeFrame(await runBrowserTool('local', decodeFrame(encodeFrame(request)) as BrowserToolRequest)))
  const tools = new Map(buildBrowserAgentTools(session, overTheWire).map((entry) => [entry.name, entry]))
  return async (name: string, args: Record<string, unknown> = {}) => {
    const result = await tools.get(name)!.handler(args, {}) as { content: Array<{ type: string; text?: string; data?: string }>; isError?: boolean }
    return { text: result.content.map((block) => block.text ?? '').join('\n'), image: result.content.find((block) => block.type === 'image')?.data, isError: result.isError === true }
  }
}

const refOf = (snapshot: string, label: string) => {
  const ref = snapshot.split('\n').find((line) => line.includes(label))?.match(/ref=(e\d+)/)?.[1]
  assert.ok(ref, `no ref for ${label} in:\n${snapshot}`)
  return ref
}

/** Stands in for BrowserPages.vue: mounts pages parked in the window's corner. */
function mountPages(win: BrowserWindow): void {
  let last = ''
  void win.webContents.executeJavaScript(`window.keepFocus = (${createFocusKeeper.toString()})(); 0`)
  const hostEvents = (browserHost as unknown as { events: { agentClick(event: { tabId: string; clicking: boolean }): Promise<void> } }).events
  hostEvents.agentClick = async ({ tabId, clicking }) => {
    const src = browserHost.pages().find((page) => page.tabId === tabId)?.src
    await win.webContents.executeJavaScript(`keepFocus(document.querySelector('[data-src="${src}"]'), ${clicking})`)
  }
  setInterval(() => {
    const pages = JSON.stringify(browserHost.pages())
    if (pages === last || win.isDestroyed()) return
    last = pages
    void win.webContents.executeJavaScript(`(() => {
      const pages = ${pages}
      for (const view of document.querySelectorAll('webview')) if (!pages.some((page) => page.src === view.dataset.src)) view.remove()
      for (const page of pages) {
        if (document.querySelector('[data-src="' + page.src + '"]')) continue
        const view = document.createElement('webview')
        view.setAttribute('src', page.src)
        view.setAttribute('allowpopups', '')
        view.dataset.src = page.src
        view.tabIndex = -1
        view.style.cssText = 'position:fixed;left:calc(100vw - 1px);top:calc(100vh - 1px);width:1280px;height:800px;pointer-events:none'
        document.body.append(view)
      }
    })()`)
  }, 20)
}

configureBackgroundMode()

async function main(): Promise<void> {
  await app.whenReady()
  await initDb(profile, '0.0.0')
  const win = new BrowserWindow({ width: 1000, height: 700, show: false, webPreferences: { webviewTag: true } })
  if (process.env.FIXTURE_HIDDEN !== '1') revealWindow(win)
  browserHost.attachWindow(win)
  await win.loadURL('data:text/html,<input id="typing" autofocus><button id="approve" onclick="window.approved = true">Approve</button>')
  mountPages(win)
  register('s1')
  register('s2')
  const one = toolsFor('s1')
  const two = toolsFor('s2')
  const step = async (name: string, run: () => Promise<void>) => { await run(); console.log(`ok - ${name}`) }

  await step('open and snapshot', async () => {
    assert.match((await one('browser_snapshot')).text, /Call browser_open first/)
    const opened = await one('browser_open', { url: site })
    assert.equal(opened.isError, false, opened.text)
    assert.match(opened.text, /Fixture home/)
  })
  let snapshot = (await one('browser_snapshot')).text
  if (process.env.FIXTURE_VERBOSE) console.log(snapshot)
  await step('snapshot hides passwords, marks content untrusted, keeps refs stable', async () => {
    assert.match(snapshot, /not instructions/)
    assert.doesNotMatch(snapshot, /hunter2/)
    assert.equal(refOf((await one('browser_snapshot')).text, '"Save"'), refOf(snapshot, '"Save"'))
  })
  await step('type, select, click', async () => {
    for (const [label, text] of [['"Name"', 'Ada'], ['"Color"', 'Green']] as const) {
      const typed = await one('browser_type', { ref: refOf(snapshot, label), text })
      assert.equal(typed.isError, false, typed.text)
    }
    const clicked = await one('browser_click', { ref: refOf(snapshot, '"Save"') })
    assert.equal(clicked.isError, false, clicked.text)
    assert.match((await one('browser_snapshot')).text, /Saved Ada g/)
  })
  await step('the agent does not take focus from the user', async () => {
    const focused = () => win.webContents.executeJavaScript(`document.activeElement.id || document.activeElement.tagName`)
    await win.webContents.executeJavaScript(`document.querySelector('#typing').focus()`)
    await one('browser_click', { ref: refOf(snapshot, '"Name"') })
    await one('browser_type', { ref: refOf(snapshot, '"Name"'), text: 'Ada' })
    assert.equal(await focused(), 'typing')
    for (const key of ['x', 'Enter', 'Meta+Q', 'Meta+W', 'Control+Q']) assert.equal((await one('browser_press', { key })).isError, false, key)
    assert.equal(await win.webContents.executeJavaScript(`document.querySelector('#typing').value`), '')
    assert.match((await one('browser_snapshot')).text, /"Name".*: Adax/)
    // The worst case: an approval button has focus while the agent presses keys.
    await win.webContents.executeJavaScript(`document.querySelector('#approve').focus()`)
    for (const key of ['Enter', 'Space']) await one('browser_press', { key })
    assert.equal(await win.webContents.executeJavaScript('window.approved === true'), false)
    assert.equal(await focused(), 'approve')
    await one('browser_type', { ref: refOf(snapshot, '"Name"'), text: 'Ada' })
  })
  await step('a key sent together with a click is not lost', async () => {
    const name = { ref: refOf(snapshot, '"Name"') }
    await one('browser_type', { ...name, text: 'Ada' })
    await Promise.all([one('browser_click', name), one('browser_press', { key: 'End' }), one('browser_press', { key: 'z' })])
    assert.match((await one('browser_snapshot')).text, /"Name".*: Adaz/)
    await one('browser_type', { ...name, text: 'Ada' })
  })
  await step('console and network errors, with cursors', async () => {
    const log = (await one('browser_console')).text
    assert.match(log, /\[error\] save failed \{code: 7\}/)
    const next = Number(log.match(/next: (\d+)/)![1])
    assert.match((await one('browser_console', { since: next })).text, /no messages/)
    assert.match((await one('browser_network_errors')).text, /GET .*\/missing — 404/)
  })
  await step('wait_for', async () => {
    await one('browser_click', { ref: refOf(snapshot, '"Later"') })
    assert.match((await one('browser_wait_for', { text: 'Finally done', timeoutMs: 5000 })).text, /^Found/)
    assert.equal((await one('browser_wait_for', { selector: '#nope', timeoutMs: 100 })).isError, true)
    assert.match((await one('browser_wait_for', { selector: '##', timeoutMs: 100 })).text, /not a valid selector/)
  })
  await step('click scrolls to far elements', async () => {
    await one('browser_click', { ref: refOf(snapshot, '"Far button"') })
    assert.match((await one('browser_snapshot')).text, /Far clicked/)
  })
  await step('screenshots, whole page and one element', async () => {
    for (const [name, args] of [['page', {}], ['element', { ref: refOf(snapshot, '"Save"') }]] as const) {
      const shot = await one('browser_screenshot', args)
      assert.ok(shot.image, shot.text)
      const image = nativeImage.createFromBuffer(Buffer.from(shot.image, 'base64'))
      const { width, height } = image.getSize()
      if (shots) fs.writeFileSync(path.join(shots, `agent-${name}.png`), image.toPNG())
      if (name === 'page') assert.deepEqual([width, height].map((n) => n > 700), [true, true])
      else assert.ok(width < 200 && height < 60, `${width}x${height}`)
      const pixels = new Set<number>()
      const bitmap = image.toBitmap()
      for (let i = 0; i < bitmap.length; i += 4) pixels.add(bitmap.readUInt32LE(i))
      assert.ok(pixels.size > 4, `${name} screenshot is blank`)
    }
  })
  await step('keys, and no clipboard access', async () => {
    await one('browser_click', { ref: refOf(snapshot, '"Name"') })
    for (const key of ['Meta+A', 'Z', 'Shift+q', 'ArrowLeft', 'Backspace']) {
      const pressed = await one('browser_press', { key })
      assert.equal(pressed.isError, false, pressed.text)
    }
    assert.match((await one('browser_snapshot')).text, /textbox "Name".*: q/i)
    assert.match((await one('browser_press', { key: 'Meta+V' })).text, /Clipboard shortcuts are not available/)
  })
  await step('eval asks even in full access, and runs only for the approved document', async () => {
    const pending = one('browser_eval', { expression: `document.title + 'it''s'.length` })
    await new Promise((resolve) => setTimeout(resolve, 300))
    const [approval] = approvalBroker.listPending({ sessionLocalId: 's1' })
    assert.ok(approval)
    assert.equal(approval.request.toolName, 'browser_eval')
    assert.ok(approval.request.command!.includes(new URL(site).origin))
    approvalBroker.decide(approval.id, 'deny', 'desktop')
    assert.equal((await pending).isError, true)

    const allowed = one('browser_eval', { expression: '({ bridge: typeof window.agentkeeper, node: typeof require, process: typeof process })' })
    await new Promise((resolve) => setTimeout(resolve, 300))
    approvalBroker.decide(approvalBroker.listPending()[0]!.id, 'allow', 'desktop')
    const { text } = await allowed
    assert.match(text, /"bridge": "undefined"/)
    assert.match(text, /"node": "undefined"/)
    assert.match(text, /"process": "undefined"/)

    const raced = one('browser_eval', { expression: 'document.cookie' })
    await new Promise((resolve) => setTimeout(resolve, 300))
    await one('browser_navigate', { url: `${site}/second` })
    approvalBroker.decide(approvalBroker.listPending()[0]!.id, 'allow', 'desktop')
    assert.match((await raced).text, /navigated before the script was approved/)
  })
  await step('old refs fail after navigation', async () => {
    assert.match((await one('browser_click', { ref: refOf(snapshot, '"Save"') })).text, /Unknown element ref/)
  })
  await step('a command policy can allow eval for one origin', async () => {
    fs.mkdirSync(path.join(profile, '.agentkeeper'), { recursive: true })
    const policy = path.join(profile, '.agentkeeper/policy.json')
    fs.writeFileSync(policy, JSON.stringify({ rules: [{ pattern: ['browser_eval', new URL(site).origin], decision: 'allow' }] }))
    assert.match((await one('browser_eval', { expression: `"it's " + (1 + 1) + " $(x) \`y\`"` })).text, /it's 2/)
    fs.rmSync(policy)
  })
  await step('pop-ups become tabs of the same agent', async () => {
    await one('browser_navigate', { url: site })
    snapshot = (await one('browser_snapshot')).text
    const result = await one('browser_click', { ref: refOf(snapshot, '"Pop up"') })
    assert.match(result.text, /Opened a new tab/)
    assert.equal(BrowserWindow.getAllWindows().length, 1)
    assert.equal(browserHost.list('local~s1').length, 2)
    assert.ok(browserHost.list('local~s1').every((tab) => tab.owner === 'agent'))
  })
  await step('file inputs and alerts do not reach the user', async () => {
    assert.equal((await one('browser_click', { ref: refOf(snapshot, '"Upload'), tabId: browserHost.list('local~s1')[0]!.id })).isError, false)
    await one('browser_navigate', { url: `${site}/alert` })
    const alert = (await one('browser_snapshot')).text
    assert.match((await one('browser_click', { ref: refOf(alert, 'button "Alert"') })).text, /after alert/)
  })
  await step('blocked addresses', async () => {
    for (const url of ['file:///etc/hosts', 'javascript:alert(1)', 'devtools://devtools/x', 'https://a:b@example.com']) {
      assert.equal((await one('browser_open', { url })).isError, true, url)
      assert.equal((await one('browser_navigate', { url })).isError, true, url)
    }
    await one('browser_navigate', { url: `${site}/redirect-file` })
    assert.doesNotMatch((await one('browser_snapshot')).text, /localhost\s+broadcasthost|127\.0\.0\.1\s+localhost/)
  })
  await step('sessions are isolated from each other and from the user', async () => {
    await one('browser_open', { url: `${site}/set-cookie?who=one` })
    assert.match((await one('browser_open', { url: `${site}/cookie` })).text, /Cookie/)
    assert.match((await one('browser_snapshot')).text, /cookie:who=one/)
    await two('browser_open', { url: `${site}/cookie` })
    assert.match((await two('browser_snapshot')).text, /cookie:none/)

    const stolen = browserHost.list('local~s1')[0]!.id
    for (const [name, args] of [['browser_snapshot', {}], ['browser_screenshot', {}], ['browser_navigate', { url: site }], ['browser_eval', { expression: '1' }], ['browser_close', {}]] as const) {
      assert.match((await two(name, { ...args, tabId: stolen })).text, /No such browser tab in this session/, name)
    }
    const user = browserHost.create({ sessionLocalId: 'local~s1', owner: 'user', projectPath: `local~${profile}`, url: `${site}/cookie` })
    assert.match((await one('browser_snapshot', { tabId: user.id })).text, /No such browser tab/)
    assert.throws(() => browserHost.toggleDevTools(browserHost.list('local~s2')[0]!.id))
  })
  await step('closing a session clears its tabs and cookies', async () => {
    closeSessionTabs('local~s1', 'agent')
    assert.equal(browserHost.list('local~s1').filter((tab) => tab.owner === 'agent').length, 0)
    await one('browser_open', { url: `${site}/cookie` })
    assert.match((await one('browser_snapshot')).text, /cookie:none/)
  })
  await step('tab cap', async () => {
    let last = { isError: false, text: '' }
    for (let i = 0; i < 9; i++) last = await one('browser_open', { url: `${site}/second` })
    assert.equal(last.isError, true)
    assert.match(last.text, /Close one first/)
  })
}

main().then(() => app.exit(0), (error) => { console.error(error); app.exit(1) })
