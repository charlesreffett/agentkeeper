import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventLog, RuntimeClient, RuntimeServer, runtimeSocketPath, type ForwardConnection } from '@agentkeeper/runtime'
import { IPC_CHANNELS } from '../shared/ipc-contract'

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: never[]) => unknown>(),
  proxies: new Map<string, string>(),
  asked: [] as string[],
  opened: [] as string[],
}))

vi.mock('electron', () => ({
  app: {}, systemPreferences: {}, nativeImage: {},
  BrowserWindow: { fromWebContents: () => ({ id: 1, isDestroyed: () => false }) },
  dialog: { showMessageBox: async (_win: unknown, options: { message: string }) => { electron.asked.push(options.message); return { response: 1 } } },
  shell: { openExternal: async (url: string) => { electron.opened.push(url) } },
  ipcMain: { handle: (channel: string, handler: never) => { electron.handlers.set(channel, handler) } },
  webContents: { getAllWebContents: () => [] },
  session: { fromPartition: (partition: string) => ({
    getUserAgent: () => 'test', setUserAgent() {}, setPermissionCheckHandler() {}, setPermissionRequestHandler() {},
    setDevicePermissionHandler() {}, setDisplayMediaRequestHandler() {}, on() {}, webRequest: { onBeforeRequest() {} },
    clearStorageData: async () => {}, closeAllConnections: async () => {},
    setProxy: async ({ proxyRules }: { proxyRules: string }) => { electron.proxies.set(partition, proxyRules) },
  }) },
}))
import { browserHost, closeRuntimePorts, openRuntimePorts, registerBrowserIpc } from './browser'
import { setRuntimeDirectory } from './runtime-router'
import type { BrowserTab, ForwardedPort } from '../shared/browser'

const BOX = 'rt-aaaaaaaa'
const OTHER = 'rt-bbbbbbbb'
const LABELS: Record<string, string> = { local: 'This computer', [BOX]: 'alice@box', [OTHER]: 'bob@other' }
const cleanup: Array<() => unknown> = []

async function site(body: string): Promise<number> {
  const server = http.createServer((_req, res) => res.end(body))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(() => { server.closeAllConnections(); server.close() })
  return (server.address() as net.AddressInfo).port
}

/**
 * A server where `shared` is a site of its own. All of them share this
 * computer's loopback, so its connection swaps the port for the real one.
 */
async function connectServer(runtimeId: string, shared: number): Promise<void> {
  const own = await site(LABELS[runtimeId]!)
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ak-rts-'))
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const socketPath = runtimeSocketPath(dir)
  const server = new RuntimeServer({ token: 't', log: new EventLog({ capacity: 5 }), version: 'test', snapshot: () => ({}), call: () => null })
  await server.listen(socketPath)
  cleanup.push(() => server.close())
  const client = new RuntimeClient({ endpoint: () => ({ socketPath, token: 't' }), client: { name: 'test', capabilities: [] }, topics: [], onEvent: () => {}, onSnapshot: () => {} })
  await client.start()
  cleanup.push(() => client.stop())
  const swap = (params: unknown) => ((params as { port?: number }).port === shared ? { ...(params as object), port: own } : params)
  const connection: ForwardConnection = {
    get state() { return client.state },
    get generation() { return client.generation },
    request: (method, params, options) => client.request(method, swap(params), options),
    notifyRaw: (method, params) => client.notifyRaw(method, swap(params)),
    onNotification: (method, handler) => client.onNotification(method, handler),
    onDisconnected: (listener) => client.onDisconnected(listener),
  }
  openRuntimePorts({ id: runtimeId, label: () => LABELS[runtimeId]!, connection })
  cleanup.push(() => closeRuntimePorts(runtimeId))
}

const call = <T>(channel: string, ...args: unknown[]) => electron.handlers.get(channel)!({ sender: {} }, ...args as never[]) as T
const openTab = (runtimeId: string, url: string) => call<BrowserTab>(IPC_CHANNELS.browserOpen, { sessionLocalId: `${runtimeId}~s`, projectPath: `${runtimeId}~/p`, url })

/** What a page of this tab gets from `localhost:<port>`, asked the way Chromium asks the tab's proxy. */
async function fromTab(tab: BrowserTab, port: number): Promise<string> {
  const rules = await vi.waitFor(() => { const value = electron.proxies.get(tab.partition); if (!value) throw new Error('no proxy yet'); return value })
  const socket = net.connect(Number(rules.split(':').at(-1)), '127.0.0.1')
  const chunks: Buffer[] = []
  socket.on('data', (chunk) => chunks.push(chunk))
  const portBytes = Buffer.alloc(2)
  portBytes.writeUInt16BE(port)
  socket.write(Buffer.concat([Buffer.from([5, 1, 0, 5, 1, 0, 3, 9]), Buffer.from('localhost'), portBytes, Buffer.from('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n')]))
  await new Promise<void>((resolve, reject) => { socket.on('close', () => resolve()); socket.on('error', reject) })
  return Buffer.concat(chunks).toString().split('\r\n\r\n').at(-1)!
}

describe('two servers and this computer with a site on the same port', () => {
  let port: number
  let url: string

  beforeEach(async () => {
    electron.proxies.clear()
    electron.asked.length = 0
    electron.opened.length = 0
    setRuntimeDirectory({ stateOf: (id) => (id in LABELS ? 'connected' : null), labelOf: (id) => LABELS[id]!, connectedIds: () => Object.keys(LABELS) })
    registerBrowserIpc(() => {})
    const window = new EventEmitter() as never as { webContents: EventEmitter }
    window.webContents = new EventEmitter()
    browserHost.attachWindow(window as never)
    cleanup.push(() => (window as never as EventEmitter).emit('closed'))
    port = await site('This computer')
    url = `http://localhost:${port}/`
    await connectServer(BOX, port)
    await connectServer(OTHER, port)
  })
  afterEach(async () => {
    for (const step of cleanup.splice(0).reverse()) await step()
    setRuntimeDirectory(null)
  })

  it('leads each tab to the machine of its session', async () => {
    const [here, box, other] = [openTab('local', url), openTab(BOX, url), openTab(OTHER, url)]
    expect([here, box, other].map((tab) => tab.machine)).toEqual([null, 'alice@box', 'bob@other'])
    expect(electron.proxies.has(here.partition)).toBe(false)
    expect(await fromTab(box, port)).toBe('alice@box')
    expect(await fromTab(other, port)).toBe('bob@other')
  })

  it('opens a port only on the machine whose tab went there', async () => {
    const box = openTab(BOX, url)
    const other = openTab(OTHER, 'about:blank')
    expect(await fromTab(box, port)).toBe('alice@box')
    expect(await fromTab(other, port)).not.toContain('bob')
    expect(browserHost.get(other.id).blockedPorts).toEqual([port])
    expect(browserHost.get(box.id).blockedPorts).toEqual([])
    call(IPC_CHANNELS.browserNavigate, other.id, url)
    expect(await fromTab(other, port)).toBe('bob@other')
  })

  it('forwards the same port of both, listed and stopped apart', async () => {
    const forward = (runtimeId: string) => call<Promise<ForwardedPort>>(IPC_CHANNELS.browserForwardPort, runtimeId, port)
    const [box, other] = [await forward(BOX), await forward(OTHER)]
    const read = async ({ localPort }: ForwardedPort) => (await fetch(`http://127.0.0.1:${localPort}/`)).text()
    expect([await read(box), await read(other)]).toEqual(['alice@box', 'bob@other'])
    call(IPC_CHANNELS.browserStopForward, BOX, port)
    expect(call(IPC_CHANNELS.browserForwards, BOX)).toEqual([])
    expect(call(IPC_CHANNELS.browserForwards, OTHER)).toEqual([other])
    expect(await read(other)).toBe('bob@other')
  })

  it('opens a link in the system browser from the machine it came from', async () => {
    for (const runtimeId of ['local', BOX, OTHER]) await call(IPC_CHANNELS.linksOpenExternal, runtimeId, url)
    expect(electron.opened[0]).toBe(url)
    expect(electron.asked.map((message) => ['alice@box', 'bob@other'].filter((label) => message.includes(label)))).toEqual([[], ['alice@box'], ['bob@other']])
    expect(await Promise.all(electron.opened.map(async (target) => (await fetch(target)).text()))).toEqual(['This computer', 'alice@box', 'bob@other'])
  })

  it('closes the tabs and forwards of one server only, and never falls back to this computer', async () => {
    const [here, , other] = [openTab('local', url), openTab(BOX, url), openTab(OTHER, url)]
    await call(IPC_CHANNELS.browserForwardPort, BOX, port)
    closeRuntimePorts(BOX)
    expect(browserHost.pages().map((page) => page.tabId)).toEqual([here.id, other.id])
    expect(await fromTab(other, port)).toBe('bob@other')
    expect(() => openTab(BOX, url)).toThrow()
    await call(IPC_CHANNELS.linksOpenExternal, BOX, url)
    expect(electron.opened).toEqual([])
    expect(call(IPC_CHANNELS.browserForwards, BOX)).toEqual([])
  })
})
