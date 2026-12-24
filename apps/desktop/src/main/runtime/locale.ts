import { createAppI18n, isUiLocale } from '../../shared/i18n/messages'
import { settingsStore } from '../settings'
import { provideI18n } from '../translate'
import { runtimeInfo } from './environment'

let i18n: ReturnType<typeof createAppI18n> | null = null

// The desktop detects the system language and owns the Chromium locale; the
// runtime only needs the catalog for the strings it returns.
export function initRuntimeLocale(): void {
  const development = !runtimeInfo().packaged
  i18n = createAppI18n({ locale: settingsStore.get().locale, includePseudo: development, development })
  provideI18n(() => i18n!)
}

export function setRuntimeLocale(locale: unknown): void {
  if (!i18n || !isUiLocale(locale, !runtimeInfo().packaged)) return
  i18n.global.locale.value = locale
}
