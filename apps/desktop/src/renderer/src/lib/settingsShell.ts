export function isSettingsRoute(path: string): boolean {
  return path === '/settings'
    || path.startsWith('/settings/')
    || /^\/plugin\/[^/]+\/settings(?:\/|$)/.test(path)
}

export function isSessionRoute(path: string): boolean {
  return path === '/sessions' || path.startsWith('/sessions/')
}

export function shouldCaptureSettingsOrigin(toPath: string, fromPath: string, hasMatchedOrigin: boolean): boolean {
  return isSettingsRoute(toPath) && !isSettingsRoute(fromPath) && hasMatchedOrigin && fromPath !== '/'
}
