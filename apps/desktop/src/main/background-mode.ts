import { app, type BrowserWindow } from 'electron'

/**
 * Lets agents and e2e scripts run the app without taking over the user's screen.
 * Packaged apps ignore it, so a leaked variable can't make the real app invisible.
 */
export function backgroundRequested(packaged: boolean, value: string | undefined): boolean {
  return !packaged && value === '1'
}

export const inBackground = backgroundRequested(app.isPackaged, process.env['AGENTKEEPER_BACKGROUND'])

/** Must run before the app is ready: macOS activates a regular app as it finishes launching. */
export function configureBackgroundMode(): void {
  if (!inBackground) return
  if (process.platform === 'darwin') app.setActivationPolicy('accessory')
  // Nobody can uncover this window, so it has to keep rendering while covered.
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
}

/** Shows a window, or in background mode makes it render without being seen or focused. */
export function revealWindow(win: BrowserWindow, options: { focus?: boolean } = {}): void {
  if (inBackground) {
    if (win.isVisible()) return
    // Shown but transparent, because a hidden window reports itself as not visible.
    win.setOpacity(0)
    win.setIgnoreMouseEvents(true)
    win.setSkipTaskbar(true)
    win.showInactive()
    return
  }
  if (options.focus && win.isMinimized()) win.restore()
  if (!win.isVisible()) win.show()
  if (options.focus) win.focus()
}
