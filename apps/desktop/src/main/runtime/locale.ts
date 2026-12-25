import { createAppI18n, isUiLocale } from '../../shared/i18n/messages'
import { settingsStore } from '../settings'
import { provideI18n } from '../translate'
import { runtimeInfo } from './environment'

let format: string | null = null
let i18n: ReturnType<typeof createAppI18n> | null = null

// The desktop detects the system language and owns the Chromium locale; the
// runtime only needs the catalog for the strings it returns.
export function initRuntimeLocale(): void {
  const development = !runtimeInfo().packaged
  i18n = createAppI18n({ locale: settingsStore.get().locale, includePseudo: development, development })
  provideI18n(() => i18n!)
}

function isLocaleTag(value: string): boolean {
  try { return Intl.getCanonicalLocales(value).length === 1 } catch { return false }
}

export function setRuntimeLocale(locale: unknown, formatLocale?: unknown): void {
  if (typeof formatLocale === 'string' && isLocaleTag(formatLocale)) format = formatLocale
  if (!i18n || !isUiLocale(locale, !runtimeInfo().packaged)) return
  i18n.global.locale.value = locale
}

/** Language and formats of the last client that announced them. */
export function runtimePluginLocale(): { language: string; format: string } {
  const language = i18n?.global.locale.value ?? 'en'
  return { language, format: format ?? language }
}
