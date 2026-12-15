import { webContents, type WebContents } from 'electron'

const untrusted = new WeakSet<WebContents>()

/** Browser tabs show arbitrary pages and must never receive app events. */
export function excludeFromBroadcasts(contents: WebContents): void {
  untrusted.add(contents)
}

export function appWebContents(): WebContents[] {
  return webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && !untrusted.has(contents))
}
