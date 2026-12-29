import type { BrowserWindow } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'

const app = vi.hoisted(() => ({ isPackaged: false, setActivationPolicy: vi.fn(), commandLine: { appendSwitch: vi.fn() } }))
vi.mock('electron', () => ({ app }))

async function load(value: string | undefined, packaged = false) {
  vi.resetModules()
  vi.stubEnv('AGENTKEEPER_BACKGROUND', value)
  app.isPackaged = packaged
  return import('./background-mode')
}

function fakeWindow(visible = false) {
  return {
    isVisible: () => visible, isMinimized: () => false,
    show: vi.fn(), showInactive: vi.fn(), focus: vi.fn(), restore: vi.fn(),
    setOpacity: vi.fn(), setIgnoreMouseEvents: vi.fn(), setSkipTaskbar: vi.fn(),
  }
}
const reveal = async (win: ReturnType<typeof fakeWindow>, value: string | undefined, packaged = false) =>
  (await load(value, packaged)).revealWindow(win as unknown as BrowserWindow, { focus: true })

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

describe('background mode', () => {
  it('never shows or focuses the window in the foreground', async () => {
    const win = fakeWindow()
    await reveal(win, '1')
    expect(win.setOpacity).toHaveBeenCalledWith(0)
    expect(win.showInactive).toHaveBeenCalledOnce()
    expect(win.show).not.toHaveBeenCalled()
    expect(win.focus).not.toHaveBeenCalled()
  })

  it.each([[undefined, false], ['0', false], ['1', true]])('shows and focuses normally with %s, packaged %s', async (value, packaged) => {
    const win = fakeWindow()
    await reveal(win, value, packaged)
    expect(win.show).toHaveBeenCalledOnce()
    expect(win.focus).toHaveBeenCalledOnce()
    expect(win.setOpacity).not.toHaveBeenCalled()
  })

  it('leaves launch untouched unless requested', async () => {
    (await load(undefined)).configureBackgroundMode()
    expect(app.setActivationPolicy).not.toHaveBeenCalled()
    expect(app.commandLine.appendSwitch).not.toHaveBeenCalled()
  })
})
