import { BrowserWindow, nativeImage, type IpcMainInvokeEvent, ipcMain } from 'electron'
import { BROWSER_COMMANDS, type BrowserAgentClick, type BrowserCommand, type BrowserTab, type OpenLinkInput, type PickedElement } from '../shared/browser'
import { IPC_CHANNELS } from '../shared/ipc-contract'
import { LOCAL_RUNTIME_ID, runtimeOf, type RuntimeId } from '../shared/runtime-identity'
import { appWebContents } from './app-web-contents'
import { CdpPage, type Screenshot } from './browser-cdp'
import { BrowserHost } from './browser-host'
import { openExternalConfirmed, openLink } from './links'
import { resolveAddress } from './navigation-policy'
import { addRuntimePorts, findPorts, RuntimePorts, runtimePorts, takeRuntimePorts, type RuntimePortsOptions } from './runtime-ports'
import { requireRuntimeId } from './runtime-router'
import { t } from './translate'

function send(channel: string, payload: unknown): void {
  for (const contents of appWebContents()) contents.send(channel, payload)
}

const ACK_TIMEOUT_MS = 500
const unacknowledged = new Map<string, () => void>()

// The click must not overtake this: both reach the renderer by different routes.
async function notifyAgentClick(event: BrowserAgentClick): Promise<void> {
  await new Promise<void>((resolve) => {
    const done = () => { clearTimeout(timer); if (unacknowledged.get(event.tabId) === done) unacknowledged.delete(event.tabId); resolve() }
    const timer = setTimeout(done, ACK_TIMEOUT_MS)
    unacknowledged.set(event.tabId, done)
    send(IPC_CHANNELS.browserAgentClick, event)
  })
}

export const browserHost = new BrowserHost({
  changed: (event) => send(IPC_CHANNELS.browserChanged, event),
  pages: (pages) => send(IPC_CHANNELS.browserPagesChanged, pages),
  found: (event) => send(IPC_CHANNELS.browserFound, event),
  agentClick: notifyAgentClick,
  shortcut: (event) => send(IPC_CHANNELS.browserShortcut, event),
})

/** Lets tabs and forwards use the machine behind a server's connection. */
export function openRuntimePorts(options: RuntimePortsOptions): void {
  closeRuntimePorts(options.id)
  const ports = new RuntimePorts(options)
  ports.onBlocked((partition) => browserHost.changedPartition(partition))
  ports.onForwardsChanged(() => send(IPC_CHANNELS.browserForwardsChanged, { runtimeId: ports.id, ports: ports.listForwards() }))
  addRuntimePorts(ports)
}

/** For a connection that was closed, not one that dropped: closes the tabs and forwards of that machine only. */
export function closeRuntimePorts(runtimeId: RuntimeId): void {
  const ports = takeRuntimePorts(runtimeId)
  if (!ports) return
  browserHost.closeRuntime(ports)
  ports.dispose()
}

const pages = new Map<string, CdpPage>()
const picking = new Set<string>()

async function page(tabId: string, agent: boolean): Promise<CdpPage> {
  let entry = pages.get(tabId)
  if (!entry) {
    const contents = await browserHost.ready(tabId)
    // Another call may have connected while this one waited.
    entry = pages.get(tabId)
    if (entry) {
      await entry.attach({ agent })
      return entry
    }
    const created = new CdpPage(contents.debugger, {
      insertText: (text) => contents.insertText(text),
      sendInputEvent: (event) => contents.sendInputEvent(event),
      click: (run) => browserHost.agentClick(tabId, run),
    })
    entry = created
    pages.set(tabId, created)
    contents.once('destroyed', () => { if (pages.get(tabId) === created) pages.delete(tabId) })
  }
  await entry.attach({ agent })
  return entry
}

/** DevTools connection for an agent's tab. Throws unless the tab is the caller's own. */
export async function agentPage(sessionLocalId: string, tabId?: string): Promise<{ tab: BrowserTab; page: CdpPage }> {
  const tab = browserHost.agentTab(sessionLocalId, tabId)
  return { tab, page: await page(tab.id, true) }
}

/** Waits for a navigation the last action may have started, then for loading to stop. */
export async function settle(tabId: string, timeoutMs = 15_000): Promise<BrowserTab> {
  const deadline = Date.now() + timeoutMs
  await new Promise((resolve) => setTimeout(resolve, 150))
  while (browserHost.get(tabId).loading && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50))
  return browserHost.get(tabId)
}

export async function openAgentTab(sessionLocalId: string, projectPath: string | null, url: string): Promise<BrowserTab> {
  const created = browserHost.create({ sessionLocalId, owner: 'agent', projectPath, runtime: runtimePorts(runtimeOf(sessionLocalId)) })
  try {
    const contents = await browserHost.ready(created.id)
    // Attached before the real page loads, so its first errors are captured.
    await contents.loadURL('about:blank')
    await page(created.id, true)
    contents.navigationHistory.clear()
    browserHost.navigate(created.id, url)
    browserHost.recordAction(created.id, 'browser_open', url)
    return await settle(created.id)
  } catch (error) {
    browserHost.close(created.id)
    throw error
  }
}

/** Device pixels are wasted on a model; scales a capture to its CSS size. */
export function toCssSize(shot: Screenshot): string {
  const image = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'))
  if (image.isEmpty() || image.getSize().width <= shot.width) return shot.data
  return image.resize({ width: shot.width, height: shot.height, quality: 'best' }).toPNG().toString('base64')
}

export function closeSessionTabs(sessionLocalId: string, owner?: 'user' | 'agent'): void {
  browserHost.closeSession(sessionLocalId, owner)
}

async function pickElement(tabId: string): Promise<PickedElement | null> {
  const { owner, url } = browserHost.get(tabId)
  if (picking.has(tabId)) return null
  picking.add(tabId)
  const entry = await page(tabId, owner === 'agent').catch((error) => {
    picking.delete(tabId)
    throw error
  })
  try {
    browserHost.focus(tabId)
    const picked = await entry.pick()
    return picked && { url, ...picked }
  } finally {
    picking.delete(tabId)
    // A user's page is attached only while picking.
    if (owner === 'user') entry.detach()
  }
}

function runCommand(tabId: string, command: BrowserCommand): void {
  switch (command) {
    case 'back': return browserHost.back(tabId)
    case 'forward': return browserHost.forward(tabId)
    case 'reload': return browserHost.reload(tabId)
    case 'stop': return browserHost.stop(tabId)
    case 'devtools': return browserHost.toggleDevTools(tabId)
    case 'zoomIn': return browserHost.setZoom(tabId, 1)
    case 'zoomOut': return browserHost.setZoom(tabId, -1)
    case 'zoomReset': return browserHost.setZoom(tabId, 0)
    case 'focus': return browserHost.focus(tabId)
  }
}

function address(input: unknown, sessionLocalId: string): string {
  const url = resolveAddress(String(input), { remote: runtimeOf(sessionLocalId) !== LOCAL_RUNTIME_ID })
  if (!url) throw new Error(t('errors.browser.badAddress'))
  return url
}

export function registerBrowserIpc(assertTrusted: (event: IpcMainInvokeEvent) => void): void {
  const handle = <A extends unknown[], R>(channel: string, fn: (event: IpcMainInvokeEvent, ...args: A) => R) => {
    ipcMain.handle(channel, (event, ...args) => {
      assertTrusted(event)
      return fn(event, ...(args as A))
    })
  }
  handle(IPC_CHANNELS.browserList, (_e, sessionLocalId: string) => browserHost.list(sessionLocalId))
  handle(IPC_CHANNELS.browserOpen, (_e, input: { sessionLocalId: string; projectPath: string | null; url: string; agent?: boolean }) => {
    const { sessionLocalId, projectPath } = input
    const url = address(input.url, sessionLocalId)
    return input.agent
      ? openAgentTab(sessionLocalId, projectPath, url)
      : browserHost.create({ sessionLocalId, owner: 'user', projectPath, runtime: runtimePorts(runtimeOf(sessionLocalId)), url })
  })
  handle(IPC_CHANNELS.browserNavigate, (_e, tabId: string, url: string) => browserHost.navigate(tabId, address(url, browserHost.get(tabId).sessionLocalId)))
  handle(IPC_CHANNELS.browserClose, (_e, tabId: string) => browserHost.close(tabId))
  handle(IPC_CHANNELS.browserCommand, (_e, tabId: string, command: BrowserCommand) => {
    if (BROWSER_COMMANDS.includes(command)) runCommand(tabId, command)
  })
  handle(IPC_CHANNELS.browserAllowPort, (_e, tabId: string, port: number) => browserHost.allowPort(tabId, Number(port)))
  handle(IPC_CHANNELS.browserForwards, (_e, runtimeId: RuntimeId) => findPorts(runtimeId)?.listForwards() ?? [])
  handle(IPC_CHANNELS.browserForwardPort, (_e, runtimeId: RuntimeId, port: number) => {
    const ports = runtimePorts(requireRuntimeId(runtimeId))
    if (!ports) throw new Error(t('errors.browser.noRemoteRuntime'))
    return ports.forward(Number(port))
  })
  handle(IPC_CHANNELS.browserStopForward, (_e, runtimeId: RuntimeId, port: number) => findPorts(runtimeId)?.stopForward(Number(port)))
  handle(IPC_CHANNELS.browserFind, (_e, tabId: string, text: string, options: { forward?: boolean; next?: boolean }) =>
    browserHost.find(tabId, String(text), options))
  handle(IPC_CHANNELS.browserShow, (_e, tabId: string | string[] | null) => browserHost.show(tabId))
  handle(IPC_CHANNELS.browserAgentClickNoted, (_e, tabId: string) => unacknowledged.get(tabId)?.())
  handle(IPC_CHANNELS.browserPages, () => browserHost.pages())
  handle(IPC_CHANNELS.browserScreenshot, async (_e, tabId: string) => (await browserHost.contents(tabId).capturePage()).toPNG().toString('base64'))
  handle(IPC_CHANNELS.browserPickElement, (_e, tabId: string) => pickElement(tabId))
  handle(IPC_CHANNELS.browserCancelPick, (_e, tabId: string) => pages.get(tabId)?.cancelPick())
  handle(IPC_CHANNELS.linksOpen, (event, input: OpenLinkInput) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return 'handled' as const
    return openLink(win, String(input.url), { invert: input.invert === true, inAppAvailable: input.inAppAvailable === true, trusted: true, runtimeId: requireRuntimeId(input.runtimeId) })
  })
  handle(IPC_CHANNELS.linksOpenExternal, async (event, runtimeId: RuntimeId, url: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win) await openExternalConfirmed(win, String(url), { trusted: true, runtimeId: requireRuntimeId(runtimeId) })
  })
}
