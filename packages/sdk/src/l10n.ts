/**
 * The host's language settings, as given to a plugin's renderer and backend.
 * `language` is the UI language (`en`, `en-GB`, `uk`, `es-419`, ...), so pick
 * catalogs with it. `format` is the user's regional format (e.g. `en-US`).
 * Pass it to `Intl` APIs for numbers, dates and relative times.
 */
export interface PluginLocale {
  language: string
  format: string
}

/** Plural forms use CLDR categories; `other` is required for every language. */
export type PluginPluralMessage = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string }
export type PluginMessage = string | PluginPluralMessage
export type PluginCatalog = Readonly<Record<string, PluginMessage>>
export type PluginMessageParams = Readonly<Record<string, string | number>>

export const DEFAULT_PLUGIN_LOCALE: PluginLocale = Object.freeze({ language: 'en', format: 'en-US' })

/** The host's development pseudo-locale. Plugins render it from English, accented and bracketed. */
export const PSEUDO_PLUGIN_LANGUAGE = 'en-XA'

/** Catalog lookup order for a UI language: the exact variant, its base language, then English. */
export function pluginLocaleChain(language: string): string[] {
  const base = language.split('-')[0] ?? language
  return [...new Set([language, base, 'en'])]
}

const PSEUDO_MAP: Record<string, string> = {
  a: 'å', c: 'ç', e: 'é', g: 'ĝ', i: 'î', n: 'ñ', o: 'ö', s: 'š', u: 'û', y: 'ý',
  A: 'Å', C: 'Ç', E: 'É', G: 'Ĝ', I: 'Î', N: 'Ñ', O: 'Ö', S: 'Š', U: 'Û', Y: 'Ý',
}

function pseudo(text: string): string {
  // Placeholders stay intact so a broken interpolation is still visible.
  const accented = text.replace(/\{[^}]*\}|./gsu, part => part.length > 1 ? part : PSEUDO_MAP[part] ?? part)
  return `⟦${accented}⟧`
}

function interpolate(message: string, params: PluginMessageParams | undefined, number: Intl.NumberFormat): string {
  if (!params) return message
  return message.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name]
    if (value === undefined) return match
    return typeof value === 'number' ? number.format(value) : value
  })
}

export interface PluginTranslator<K extends string> {
  readonly locale: PluginLocale
  /**
   * Translates `key`. `{name}` placeholders come from `params`; numbers are
   * formatted for the user's region. Plural messages choose their form from
   * `params.count`.
   */
  t(key: K, params?: PluginMessageParams): string
}

/**
 * Builds a translator over a plugin's bundled catalogs. `en` is the source of
 * truth and other languages may be partial. Missing keys fall back along
 * {@link pluginLocaleChain}.
 */
export function createPluginTranslator<C extends PluginCatalog>(
  catalogs: { en: C } & Readonly<Record<string, Partial<Record<keyof C, PluginMessage>>>>,
  locale: PluginLocale = DEFAULT_PLUGIN_LOCALE,
): PluginTranslator<Extract<keyof C, string>> {
  const isPseudo = locale.language === PSEUDO_PLUGIN_LANGUAGE
  const chain = pluginLocaleChain(locale.language).filter(tag => tag in catalogs)
  const number = new Intl.NumberFormat(locale.format)
  const plurals = new Map<string, Intl.PluralRules>()
  const pluralRules = (language: string) => {
    let rules = plurals.get(language)
    if (!rules) plurals.set(language, rules = new Intl.PluralRules(language))
    return rules
  }
  return {
    locale,
    t(key, params) {
      for (const language of chain) {
        const message = catalogs[language]?.[key]
        if (message === undefined) continue
        let text: string
        if (typeof message === 'string') {
          text = message
        } else {
          const count = Number(params?.count ?? 0)
          text = message[pluralRules(language).select(count)] ?? message.other
        }
        const result = interpolate(text, params, number)
        return isPseudo ? pseudo(result) : result
      }
      return key
    },
  }
}

const RELATIVE_UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 365 * 24 * 60 * 60_000],
  ['month', 30 * 24 * 60 * 60_000],
  ['week', 7 * 24 * 60 * 60_000],
  ['day', 24 * 60 * 60_000],
  ['hour', 60 * 60_000],
  ['minute', 60_000],
]

/** "5 minutes ago" / "in 2 days", in the user's regional format. */
export function formatRelativeTime(value: string | number | Date, locale: PluginLocale = DEFAULT_PLUGIN_LOCALE, now = Date.now()): string {
  const time = new Date(value).getTime()
  if (Number.isNaN(time)) return ''
  const format = new Intl.RelativeTimeFormat(locale.format, { numeric: 'auto', style: 'short' })
  const delta = time - now
  for (const [unit, size] of RELATIVE_UNITS) {
    if (Math.abs(delta) >= size) return format.format(Math.round(delta / size), unit)
  }
  return format.format(0, 'minute')
}

const MANIFEST_KEY = /^%([\w.-]+)%$/

/**
 * Resolves `%key%` manifest values against a plugin's `l10n/<tag>.json`
 * catalogs. Pass the catalogs in lookup order (see {@link pluginLocaleChain}).
 * A key missing from every catalog keeps its literal value.
 */
export function resolveManifestString(value: string, catalogs: readonly PluginCatalog[]): string {
  const key = MANIFEST_KEY.exec(value)?.[1]
  if (!key) return value
  for (const catalog of catalogs) {
    const message = catalog[key]
    if (typeof message === 'string') return message
  }
  return value
}

interface LocalizableSetting {
  title?: string
  description?: string
  placeholder?: string
}

interface LocalizableManifest {
  description?: string
  contributes?: { navigation?: Array<{ label: string }>; settings?: Array<{ label: string }> }
  settings_schema?: { properties: Record<string, LocalizableSetting> }
}

const SETTING_FIELDS = ['title', 'description', 'placeholder'] as const

/**
 * A copy of `manifest` with its display strings resolved: description,
 * navigation and settings-page labels, and settings field text. Ids, routes
 * and permissions are untouched.
 */
export function localizeManifest<M extends LocalizableManifest>(manifest: M, catalogs: readonly PluginCatalog[]): M {
  const resolve = (value: string) => resolveManifestString(value, catalogs)
  const contributes = manifest.contributes
  const schema = manifest.settings_schema
  return {
    ...manifest,
    ...(manifest.description === undefined ? {} : { description: resolve(manifest.description) }),
    ...(contributes ? {
      contributes: {
        ...contributes,
        ...(contributes.navigation ? { navigation: contributes.navigation.map(item => ({ ...item, label: resolve(item.label) })) } : {}),
        ...(contributes.settings ? { settings: contributes.settings.map(item => ({ ...item, label: resolve(item.label) })) } : {}),
      },
    } : {}),
    ...(schema ? {
      settings_schema: {
        ...schema,
        properties: Object.fromEntries(Object.entries(schema.properties).map(([name, property]) => [name, {
          ...property,
          ...Object.fromEntries(SETTING_FIELDS.flatMap(field => property[field] === undefined ? [] : [[field, resolve(property[field])]])),
        }])),
      },
    } : {}),
  }
}

/** Every `%key%` reference in a manifest, so packaging can check that `l10n/en.json` defines it. */
export function manifestStringKeys(manifest: LocalizableManifest): string[] {
  const values = [
    manifest.description,
    ...(manifest.contributes?.navigation ?? []).map(item => item.label),
    ...(manifest.contributes?.settings ?? []).map(item => item.label),
    ...Object.values(manifest.settings_schema?.properties ?? {}).flatMap(property => SETTING_FIELDS.map(field => property[field])),
  ]
  return values.flatMap(value => {
    const key = value === undefined ? undefined : MANIFEST_KEY.exec(value)?.[1]
    return key ? [key] : []
  })
}
