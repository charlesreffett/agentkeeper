import { app, nativeImage, type BrowserWindow, type WebContents } from 'electron'
import { clientSettings } from './client-settings'
import { t } from './translate'

const DOT_SIZE = 32

/** Windows has no numeric badge, only a small picture over the taskbar button. */
function dot(): Electron.NativeImage {
  const pixels = Buffer.alloc(DOT_SIZE * DOT_SIZE * 4)
  const center = (DOT_SIZE - 1) / 2
  for (let i = 0; i < DOT_SIZE * DOT_SIZE; i++) {
    const distance = Math.hypot(i % DOT_SIZE - center, Math.floor(i / DOT_SIZE) - center)
    // BGRA
    if (distance <= center) pixels.set([0x44, 0x44, 0xef, 0xff], i * 4)
  }
  return nativeImage.createFromBitmap(pixels, { width: DOT_SIZE, height: DOT_SIZE })
}

let window: BrowserWindow | null = null
let count = 0

function apply(): void {
  const shown = clientSettings.get().notificationBadge ? count : 0
  if (process.platform !== 'win32') app.setBadgeCount(shown)
  else if (window && !window.isDestroyed()) {
    window.setOverlayIcon(shown ? dot() : null, shown ? t('shell.inbox.count', { count: shown }) : '')
  }
}

export function setInboxBadge(value: unknown): void {
  if (!Number.isSafeInteger(value) || (value as number) < 0) return
  count = value as number
  apply()
}

clientSettings.onChanged((_settings, changed) => {
  if ('notificationBadge' in changed) apply()
})

/** Only a running page knows the count, so nothing stays behind when it reloads, crashes, or closes. */
export function attachInboxBadge(win: BrowserWindow): void {
  window = win
  const contents: WebContents = win.webContents
  const reset = () => { if (window === win) setInboxBadge(0) }
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) reset()
  })
  contents.on('render-process-gone', reset)
  win.on('closed', reset)
}
