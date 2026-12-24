import { app, BrowserWindow } from 'electron'
import { IPC_CHANNELS, type I18nState } from '../shared/ipc-contract'
import {
  LOCALE_DEFINITIONS,
  MATCH_SYSTEM_FORMAT,
  PSEUDO_LOCALE,
  isValidFormatTag,
  matchSystemLocale,
  resolveFormatLocale,
  type UiLocale,
} from '../shared/i18n/locales'
import { SHIPPED_LOCALES, createAppI18n, isUiLocale } from '../shared/i18n/messages'
import { provideI18n } from './translate'
import { clientSettings } from './client-settings'

const development = !app.isPackaged
let i18n: ReturnType<typeof createAppI18n> | null = null
let launchLocale: UiLocale | null = null
const listeners = new Set<() => void>()

function chromiumLocale(locale: UiLocale): string {
  return locale === PSEUDO_LOCALE ? 'en-US' : LOCALE_DEFINITIONS[locale].chromium
}

function systemLanguages(): string[] {
  try {
    return app.getPreferredSystemLanguages()
  } catch {
    return []
  }
}

/**
 * Runs before `app.whenReady` because Chromium reads `--lang` only at launch.
 * Until the user picks a language, every launch re-detects, so a system
 * language whose catalog ships later is picked up without user action.
 */
export function initLocale(): UiLocale {
  const settings = clientSettings.get()
  let locale = settings.locale
  if (!settings.localeChosen) {
    const detected = matchSystemLocale(systemLanguages(), SHIPPED_LOCALES)
    if (detected !== locale) locale = clientSettings.set({ locale: detected }).locale
  }
  launchLocale = locale
  app.commandLine.appendSwitch('lang', chromiumLocale(locale))
  i18n = createAppI18n({ locale, includePseudo: development, development })
  return locale
}

function instance(): ReturnType<typeof createAppI18n> {
  return i18n ?? (initLocale(), i18n!)
}

provideI18n(instance)
export { t } from './translate'

export function getI18nState(): I18nState {
  const settings = clientSettings.get()
  const system = systemLanguages()
  const available = [
    ...SHIPPED_LOCALES.map((id) => ({ id, endonym: LOCALE_DEFINITIONS[id].endonym })),
    ...(development ? [{ id: PSEUDO_LOCALE, endonym: 'Ƥšéûðö (en-XA)' }] : []),
  ] as I18nState['available']
  return {
    locale: settings.locale,
    formatLocale: resolveFormatLocale(settings.regionalFormat, system, settings.locale),
    regionalFormat: settings.regionalFormat,
    systemLanguages: system,
    available,
    restartPending: launchLocale !== null && chromiumLocale(launchLocale) !== chromiumLocale(settings.locale),
  }
}

function broadcast(): I18nState {
  const state = getI18nState()
  for (const listener of listeners) listener()
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send(IPC_CHANNELS.i18nChanged, state)
  return state
}

export function setLocale(locale: unknown): I18nState {
  if (!isUiLocale(locale, development)) throw new Error(`Unsupported locale: ${String(locale)}`)
  clientSettings.set({ locale, localeChosen: true })
  instance().global.locale.value = locale
  return broadcast()
}

export function setRegionalFormat(tag: unknown): I18nState {
  if (typeof tag !== 'string' || (tag !== MATCH_SYSTEM_FORMAT && !isValidFormatTag(tag))) {
    throw new Error(`Unsupported regional format: ${String(tag)}`)
  }
  clientSettings.set({ regionalFormat: tag })
  return broadcast()
}

/** Main-process surfaces built from `t()` (menus, tray) re-render through this. */
export function onLocaleChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
