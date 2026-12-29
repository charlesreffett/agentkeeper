import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  on: true,
  setBadgeCount: vi.fn(),
  changed: null as null | ((settings: unknown, changed: object) => void),
}))
vi.mock('electron', () => ({
  app: { setBadgeCount: state.setBadgeCount },
  nativeImage: { createFromBitmap: (pixels: Buffer) => ({ pixels }) },
}))
vi.mock('./client-settings', () => ({
  clientSettings: {
    get: () => ({ notificationBadge: state.on }),
    onChanged: (listener: typeof state.changed) => { state.changed = listener },
  },
}))

import { attachInboxBadge, setInboxBadge } from './inbox-badge'

function openWindow() {
  const win = Object.assign(new EventEmitter(), { webContents: new EventEmitter(), isDestroyed: () => false, setOverlayIcon: vi.fn() })
  attachInboxBadge(win as never)
  return win
}
const on = (platform: NodeJS.Platform) => vi.spyOn(process, 'platform', 'get').mockReturnValue(platform)

beforeEach(() => {
  state.on = true
  on('darwin')
  setInboxBadge(0)
  state.setBadgeCount.mockClear()
})

describe('Inbox badge', () => {
  it('shows the count, clears with it, and ignores anything else', () => {
    for (const value of [3, 0, -1, 1.5, '4', NaN]) setInboxBadge(value)
    expect(state.setBadgeCount.mock.calls).toEqual([[3], [0]])
  })

  it('follows the setting without losing the count', () => {
    setInboxBadge(2)
    state.on = false
    state.changed!({}, { notificationBadge: false })
    setInboxBadge(5)
    state.on = true
    state.changed!({}, { notificationBadge: true })
    expect(state.setBadgeCount.mock.calls).toEqual([[2], [0], [0], [5]])
  })

  it('clears on reload, crash and close, but not on a route change or for an old window', () => {
    const old = openWindow()
    const win = openWindow()
    setInboxBadge(2)
    state.setBadgeCount.mockClear()
    win.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    win.webContents.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
    old.emit('closed')
    expect(state.setBadgeCount).not.toHaveBeenCalled()
    win.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    win.webContents.emit('render-process-gone')
    win.emit('closed')
    expect(state.setBadgeCount.mock.calls).toEqual([[0], [0], [0]])
  })

  it('uses a described dot on Windows', () => {
    on('win32')
    const win = openWindow()
    setInboxBadge(2)
    expect(win.setOverlayIcon).toHaveBeenLastCalledWith(expect.anything(), 'Inbox (2 requiring attention)')
    setInboxBadge(0)
    expect(win.setOverlayIcon).toHaveBeenLastCalledWith(null, '')
    expect(state.setBadgeCount).not.toHaveBeenCalled()
  })
})
