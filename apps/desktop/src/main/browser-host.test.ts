import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {}, dialog: {}, systemPreferences: {},
  session: { fromPartition: () => ({
    getUserAgent: () => 'test', setUserAgent() {}, setPermissionCheckHandler() {},
    setPermissionRequestHandler() {}, setDevicePermissionHandler() {}, setDisplayMediaRequestHandler() {},
    on() {}, webRequest: { onBeforeRequest() {} }, clearStorageData: async () => {},
  }) },
}))
import { BrowserHost } from './browser-host'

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
