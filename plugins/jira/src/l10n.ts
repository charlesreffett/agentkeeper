import { createPluginTranslator, DEFAULT_PLUGIN_LOCALE, type PluginLocale, type PluginMessageParams } from '@agentkeeper/sdk'
import en from '../l10n/en.json'
import ru from '../l10n/ru.json'
import uk from '../l10n/uk.json'
import es from '../l10n/es.json'
import fr from '../l10n/fr.json'

// Other languages add `l10n/<tag>.json` and an entry here. The host reads the
// same files for `%key%` values in manifest.json.
const catalogs = { en, ru, uk, es, fr }

export type MessageKey = keyof typeof en

let translator = createPluginTranslator(catalogs, DEFAULT_PLUGIN_LOCALE)

export function setLocale(locale: PluginLocale): void {
  translator = createPluginTranslator(catalogs, locale)
}

export function currentLocale(): PluginLocale {
  return translator.locale
}

export function t(key: MessageKey, params?: PluginMessageParams): string {
  return translator.t(key, params)
}
