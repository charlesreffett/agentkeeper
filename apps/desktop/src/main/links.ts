import { dialog, shell, type BrowserWindow } from 'electron'
import { isAllowedBrowserNavigation, normalizeExternalUrl, routeLink } from './navigation-policy'
import { runtimePorts } from './runtime-ports'
import { runtimeLabel } from './runtime-router'
import { loopbackPort } from '../shared/browser'
import { runtimeModule } from './runtime-link'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '../shared/runtime-identity'
import type * as ClientFacade from './runtime/client-facade'
import { clientSettings } from './client-settings'
import { t } from './translate'

// Dev servers started by project actions open in the app; when the runtime
// cannot answer, links fall back to the user's rules alone.
async function liveServerUrls(runtimeId: RuntimeId): Promise<string[]> {
  return runtimeModule<typeof ClientFacade>('clientFacade', runtimeId).liveServerUrls().catch(() => [])
}

/** Host as the user should read it: `localhost:3000 on alice@box` when that is another machine. */
function describeHost(url: string, host: string, runtimeId: RuntimeId): string {
  return runtimeId !== LOCAL_RUNTIME_ID && loopbackPort(url) !== null
    ? t('native.dialog.openLink.hostOnMachine', { host, machine: runtimeLabel(runtimeId) })
    : host
}

/**
 * Opens a confirmed URL in the system browser. `localhost` in a remote
 * session means that machine, so its port is brought here first.
 */
async function openInSystemBrowser(url: string, runtimeId: RuntimeId): Promise<void> {
  const port = loopbackPort(url)
  const ports = port === null ? null : runtimePorts(runtimeId)
  if (!ports || port === null) return shell.openExternal(url)
  const { localPort } = await ports.forward(port)
  const target = new URL(url)
  // Not `localhost`: that could reach another program listening on ::1.
  target.hostname = '127.0.0.1'
  target.port = String(localPort)
  await shell.openExternal(target.href)
}

const prompting = new Set<number>()
const cooldowns = new Map<number, number>()
const PROMPT_COOLDOWN_MS = 10_000

export function forgetLinkWindow(windowId: number): void {
  prompting.delete(windowId)
  cooldowns.delete(windowId)
}

// Requests with no known click behind them (a plugin calling window.open) are
// rate limited; a real click is not.
async function prompt<T>(win: BrowserWindow, trusted: boolean, ask: () => Promise<T>): Promise<T | null> {
  if (win.isDestroyed() || prompting.has(win.id)) return null
  if (!trusted) {
    if (Date.now() < (cooldowns.get(win.id) ?? 0)) return null
    cooldowns.set(win.id, Date.now() + PROMPT_COOLDOWN_MS)
  }
  prompting.add(win.id)
  try {
    return await ask()
  } catch (error) {
    console.warn('[navigation] failed to open link:', error)
    return null
  } finally {
    prompting.delete(win.id)
  }
}

export interface ExternalLinkOptions {
  trusted: boolean
  /** The machine the link came from, where its `localhost` is. */
  runtimeId: RuntimeId
}

export async function openExternalConfirmed(win: BrowserWindow, requestedUrl: string, options: ExternalLinkOptions): Promise<void> {
  const target = normalizeExternalUrl(requestedUrl, { allowLocal: options.trusted })
  if (!target) return
  await prompt(win, options.trusted, async () => {
    const result = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: [t('common.action.cancel'), t('native.dialog.openExternal.open')],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: t('native.dialog.openExternal.title'),
      message: t('native.dialog.openExternal.message', { host: describeHost(target, loopbackPort(target) !== null ? new URL(target).host : new URL(target).hostname, options.runtimeId) }),
      detail: target,
    })
    if (result.response === 1) await openInSystemBrowser(target, options.runtimeId)
  })
}

export interface OpenLinkOptions extends ExternalLinkOptions {
  invert: boolean
  inAppAvailable: boolean
}

/** Returns `in-app` when the caller should open a tab; everything else is done here. */
export async function openLink(win: BrowserWindow, requestedUrl: string, options: OpenLinkOptions): Promise<'in-app' | 'handled'> {
  const url = normalizeExternalUrl(requestedUrl, { allowLocal: true })
  if (!url) return 'handled'
  const remote = options.runtimeId !== LOCAL_RUNTIME_ID
  const target = routeLink(url, { ...options, rules: clientSettings.get().browser.links, devServerUrls: await liveServerUrls(options.runtimeId), remote })
  if (target === 'external') {
    await openExternalConfirmed(win, url, options)
    return 'handled'
  }
  if (target === 'in-app') return 'in-app'
  const choice = await prompt(win, options.trusted, () => dialog.showMessageBox(win, {
    type: 'question',
    buttons: [t('common.action.cancel'), t('native.dialog.openExternal.open'), t('native.dialog.openLink.inApp')],
    defaultId: 2,
    cancelId: 0,
    noLink: true,
    title: t('native.dialog.openLink.title'),
    message: t('native.dialog.openLink.message', { host: describeHost(url, new URL(url).host, options.runtimeId) }),
    detail: url,
  }))
  if (choice?.response === 1) await openInSystemBrowser(url, options.runtimeId).catch((error) => console.warn('[navigation] failed to open external URL:', error))
  return choice?.response === 2 && isAllowedBrowserNavigation(url, { remote }) ? 'in-app' : 'handled'
}
