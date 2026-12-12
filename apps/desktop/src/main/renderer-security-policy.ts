/** Security-sensitive BrowserWindow defaults, isolated so tests can pin them. */
export const RENDERER_SECURITY_WEB_PREFERENCES = Object.freeze({
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  nodeIntegrationInWorker: false,
  webviewTag: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
})

export function allowAudio(entry: string, url: string, permission: string, types?: readonly string[]) {
  if (permission !== 'media' || types?.length !== 1 || types[0] !== 'audio') return false
  try {
    const a = new URL(entry),
      b = new URL(url)
    return a.protocol === 'file:'
      ? b.protocol === 'file:' && a.host === b.host && a.pathname === b.pathname
      : a.origin !== 'null' && a.origin === b.origin
  } catch {
    return false
  }
}

// Installing a handler replaces Electron's allow-all default for every
// permission. Only microphone access is narrowed; clipboard, notifications,
// and fullscreen keep their previous behavior.
export function allowPermission(
  entry: string,
  mainFrame: boolean,
  url: string,
  permission: string,
  types?: readonly string[],
) {
  if (permission !== 'media') return true
  return mainFrame && allowAudio(entry, url, permission, types)
}
