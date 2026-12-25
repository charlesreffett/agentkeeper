import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

const proxies = vi.hoisted(() => [] as Array<{ partition: string; rules: string; bypass: string }>)
const requestFilters = vi.hoisted(() => new Map<string, (details: { url: string }, callback: (result: { cancel: boolean }) => void) => void>())

vi.mock('electron', () => ({
  app: {}, dialog: {}, systemPreferences: {},
  session: { fromPartition: (partition: string) => ({
    getUserAgent: () => 'test', setUserAgent() {}, setPermissionCheckHandler() {},
    setPermissionRequestHandler() {}, setDevicePermissionHandler() {}, setDisplayMediaRequestHandler() {},
    on() {}, webRequest: { onBeforeRequest: (filter: never) => { requestFilters.set(partition, filter) } }, clearStorageData: async () => {},
    setProxy: async (config: { proxyRules: string; proxyBypassRules: string }) => { proxies.push({ partition, rules: config.proxyRules, bypass: config.proxyBypassRules }) },
    closeAllConnections: async () => {},
  }) },
}))
import { BrowserHost } from './browser-host'
import type { RuntimePorts } from './runtime-ports'

describe('worker browser ownership', () => {
  it('isolates navigation, lookup, partitions, and closing across concurrent workers', () => {
    const host = new BrowserHost({ changed() {}, pages() {}, found() {}, shortcut() {}, agentClick: async () => {} })
    const window = new EventEmitter() as any
    window.webContents = new EventEmitter()
    host.attachWindow(window)
    const a = host.create({ sessionLocalId: 'worker-a', projectPath: '/project', owner: 'agent', url: 'http://localhost:3000/a' })
    const b = host.create({ sessionLocalId: 'worker-b', projectPath: '/project', owner: 'agent', url: 'http://localhost:3010/b' })
    expect(a.partition).not.toBe(b.partition)
    expect(() => host.agentTab('worker-a', b.id)).toThrow()
    host.navigate(a.id, 'http://localhost:3000/changed')
    expect(host.agentTab('worker-b', b.id).url).toBe('http://localhost:3010/b')
    host.close(a.id)
    expect(host.list('worker-a')).toEqual([])
    expect(host.agentTab('worker-b', b.id).url).toBe('http://localhost:3010/b')
    host.close(b.id)
  })
})

describe('tabs of a remote runtime', () => {
  function runtime(id: string) {
    let ready!: (port: number) => void
    const opened: number[] = []
    const released: Array<[string, boolean]> = []
    const ports = {
      id, label: `alice@${id}`, blockedPorts: () => [22], openPort: (_partition: string, port: number) => { opened.push(port) },
      proxyFor: () => new Promise<number>((resolve) => { ready = resolve }), release: (partition: string, forget: boolean) => { released.push([partition, forget]) },
    }
    return { ports: ports as unknown as RuntimePorts, opened, released, ready: (port: number) => ready(port) }
  }
  function host() {
    const created = new BrowserHost({ changed() {}, pages() {}, found() {}, shortcut() {}, agentClick: async () => {} })
    const window = new EventEmitter() as any
    window.webContents = new EventEmitter()
    created.attachWindow(window)
    return created
  }
  const cancelled = (partition: string, url: string) => new Promise((resolve) => requestFilters.get(partition)!({ url }, (result) => resolve(result.cancel)))

  it('keeps every request back until the proxy is set, loopback included', async () => {
    const box = runtime('box')
    const tab = host().create({ sessionLocalId: 's', projectPath: '/p', owner: 'user', runtime: box.ports, url: 'http://localhost:3000/' })
    expect(tab).toMatchObject({ url: 'http://localhost:3000/', machine: 'alice@box', blockedPorts: [22] })
    expect(await cancelled(tab.partition, 'http://localhost:3000/')).toBe(true)
    expect(await cancelled(tab.partition, 'wss://example.com/')).toBe(true)
    box.ready(4321)
    await vi.waitFor(async () => expect(await cancelled(tab.partition, 'http://localhost:3000/')).toBe(false))
    expect(proxies.at(-1)).toEqual({ partition: tab.partition, rules: 'socks5://127.0.0.1:4321', bypass: '<-loopback>' })
    expect(await cancelled(tab.partition, 'file:///etc/passwd')).toBe(true)
  })

  it('opens ports for addresses someone chose, not for ones a page opened', () => {
    const box = runtime('box')
    const browser = host()
    const options = { sessionLocalId: 's', projectPath: '/p', owner: 'user' as const, runtime: box.ports }
    const tab = browser.create({ ...options, url: 'http://localhost:3000/' })
    browser.create({ ...options, url: 'http://localhost:22/', fromPage: true })
    browser.navigate(tab.id, 'https://example.com/')
    browser.navigate(tab.id, 'http://127.0.0.1:4000/')
    expect(box.opened).toEqual([3000, 4000])
  })

  it('separates the same project path by machine, and closes ports with the last tab', () => {
    const [box, other] = [runtime('box'), runtime('other')]
    const browser = host()
    const options = { sessionLocalId: 's', projectPath: '/p', owner: 'user' as const }
    const tabs = [browser.create(options), browser.create({ ...options, runtime: box.ports }), browser.create({ ...options, runtime: other.ports })]
    expect(new Set(tabs.map((tab) => tab.partition)).size).toBe(3)
    const second = browser.create({ ...options, runtime: box.ports })
    browser.close(second.id)
    expect(box.released).toEqual([])
    browser.closeRuntime(box.ports)
    expect(box.released).toEqual([[tabs[1]!.partition, false]])
    expect(browser.list('s').map((tab) => tab.id)).toEqual([tabs[0]!.id, tabs[2]!.id])
  })
})
