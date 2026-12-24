import { dialog, shell, type BrowserWindow } from 'electron'
import { isAllowedBrowserNavigation, normalizeExternalUrl, routeLink } from './navigation-policy'
import { runtimeModule } from './runtime-link'
import { LOCAL_RUNTIME_ID } from '../shared/runtime-identity'
import type * as ClientFacade from './runtime/client-facade'
import { clientSettings } from './client-settings'
import { t } from './translate'

const clientFacade = runtimeModule<typeof ClientFacade>('clientFacade', LOCAL_RUNTIME_ID)

// Dev servers started by project actions open in the app; when the runtime
// cannot answer, links fall back to the user's rules alone.
async function liveServerUrls(): Promise<string[]> {
  return clientFacade.liveServerUrls().catch(() => [])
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

export async function openExternalConfirmed(win: BrowserWindow, requestedUrl: string, options: { trusted: boolean }): Promise<void> {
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
      message: t('native.dialog.openExternal.message', { host: new URL(target).hostname }),
      detail: target,
    })
    if (result.response === 1) await shell.openExternal(target)
  })
}

export interface OpenLinkOptions {
  invert: boolean
  inAppAvailable: boolean
  trusted: boolean
}

/** Returns `in-app` when the caller should open a tab; everything else is done here. */
export async function openLink(win: BrowserWindow, requestedUrl: string, options: OpenLinkOptions): Promise<'in-app' | 'handled'> {
  const url = normalizeExternalUrl(requestedUrl, { allowLocal: true })
  if (!url) return 'handled'
  const target = routeLink(url, { ...options, rules: clientSettings.get().browser.links, devServerUrls: await liveServerUrls() })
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
    message: t('native.dialog.openLink.message', { host: new URL(url).host }),
    detail: url,
  }))
  if (choice?.response === 1) await shell.openExternal(url).catch((error) => console.warn('[navigation] failed to open external URL:', error))
  return choice?.response === 2 && isAllowedBrowserNavigation(url) ? 'in-app' : 'handled'
}
