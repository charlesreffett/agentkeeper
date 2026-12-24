import { BrowserWindow, type WebContents } from 'electron'
import { IPC_CHANNELS } from '../shared/ipc-contract'
import { UI_FONT_SIZE, clampFontSize, uiZoomFactor } from '../shared/theme'
import { clientSettings } from './client-settings'

export type UiFontSizeStep = 1 | -1 | 'reset'

export function nextUiFontSize(current: number, step: UiFontSizeStep): number {
  if (step === 'reset') return UI_FONT_SIZE.default
  return clampFontSize(current + step, UI_FONT_SIZE)
}

let zoomed: (() => void) | null = null

/** Browser pages inherit the app's zoom, so their host has to put theirs back. */
export function onAppZoom(listener: () => void): void {
  zoomed = listener
}

export function setAppZoom(contents: WebContents, uiFontSize: number): void {
  contents.setZoomFactor(uiZoomFactor(uiFontSize))
  zoomed?.()
}

/**
 * The single path for zoom gestures (View menu, Ctrl/Cmd+scroll). Routing them
 * through the uiFontSize setting keeps one zoom level that survives restarts
 * and stays in sync with the Appearance page.
 */
export function stepUiFontSize(step: UiFontSizeStep): void {
  const current = clientSettings.get().uiFontSize
  const next = nextUiFontSize(current, step)
  if (next === current) return
  clientSettings.set({ uiFontSize: next })
  for (const win of BrowserWindow.getAllWindows()) {
    setAppZoom(win.webContents, next)
    win.webContents.send(IPC_CHANNELS.settingsUiFontSizeChanged, next)
  }
}
