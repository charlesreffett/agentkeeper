export type LocaleId = 'en' | 'en-GB' | 'ru' | 'uk' | 'es-ES' | 'es-419' | 'fr' | 'fr-CA'

/** Development-only locale that pads and accents every English message. */
export const PSEUDO_LOCALE = 'en-XA'
export type UiLocale = LocaleId | typeof PSEUDO_LOCALE

export interface LocaleDefinition {
  id: LocaleId
  /** Catalog directory holding the full key set this variant overlays. */
  base: 'en' | 'ru' | 'uk' | 'es' | 'fr'
  /** Shown in the language picker, written in the language itself. */
  endonym: string
  /** Named this way in the session reply instruction sent to the model. */
  englishName: string
  /** Chromium locale pack passed to `--lang`. */
  chromium: string
  /** Default speech recognition / synthesis locale. */
  speech: string
}

export const LOCALE_DEFINITIONS: Record<LocaleId, LocaleDefinition> = {
  en: { id: 'en', base: 'en', endonym: 'English (US)', englishName: 'American English', chromium: 'en-US', speech: 'en-US' },
  'en-GB': { id: 'en-GB', base: 'en', endonym: 'English (UK)', englishName: 'British English', chromium: 'en-GB', speech: 'en-GB' },
  ru: { id: 'ru', base: 'ru', endonym: 'Русский', englishName: 'Russian', chromium: 'ru', speech: 'ru-RU' },
  uk: { id: 'uk', base: 'uk', endonym: 'Українська', englishName: 'Ukrainian', chromium: 'uk', speech: 'uk-UA' },
  'es-ES': { id: 'es-ES', base: 'es', endonym: 'Español (España)', englishName: 'European Spanish', chromium: 'es', speech: 'es-ES' },
  'es-419': { id: 'es-419', base: 'es', endonym: 'Español (Latinoamérica)', englishName: 'Latin American Spanish', chromium: 'es-419', speech: 'es-MX' },
  fr: { id: 'fr', base: 'fr', endonym: 'Français (France)', englishName: 'French', chromium: 'fr', speech: 'fr-FR' },
  'fr-CA': { id: 'fr-CA', base: 'fr', endonym: 'Français (Canada)', englishName: 'Canadian French', chromium: 'fr', speech: 'fr-CA' },
}

export const DEFAULT_LOCALE: LocaleId = 'en'

export function speechLocale(locale: UiLocale): string {
  return locale === PSEUDO_LOCALE ? LOCALE_DEFINITIONS.en.speech : LOCALE_DEFINITIONS[locale].speech
}

export function isLocaleId(value: unknown): value is LocaleId {
  return typeof value === 'string' && Object.hasOwn(LOCALE_DEFINITIONS, value)
}

// Commonwealth English reads British spelling; Canada is closer to US usage.
const BRITISH_ENGLISH_REGIONS = new Set(['GB', 'UK', 'AU', 'NZ', 'IE', 'IN', 'ZA', 'SG', 'HK', 'MT', 'PK', 'NG', 'KE'])

function parseTag(tag: string): { language: string; region: string | undefined } | null {
  try {
    const locale = new Intl.Locale(tag.replace(/_/g, '-'))
    return { language: locale.language, region: locale.region }
  } catch {
    return null
  }
}

/** The catalog variant a single system language tag maps to, shipped or not. */
export function variantForTag(tag: string): LocaleId | null {
  const parsed = parseTag(tag)
  if (!parsed) return null
  const { language, region } = parsed
  switch (language) {
    case 'en': return region && BRITISH_ENGLISH_REGIONS.has(region) ? 'en-GB' : 'en'
    case 'ru': return 'ru'
    case 'uk': return 'uk'
    case 'es': return !region || region === 'ES' ? 'es-ES' : 'es-419'
    case 'fr': return region === 'CA' ? 'fr-CA' : 'fr'
    default: return null
  }
}

/**
 * Picks the catalog for the user's ordered system languages. A variant that
 * has not shipped yields to a shipped sibling of the same language before the
 * next system language is considered, so `es-MX` reads `es-ES` rather than
 * dropping to English while only one Spanish catalog exists.
 */
export function matchSystemLocale(systemTags: readonly string[], available: readonly LocaleId[]): LocaleId {
  for (const tag of systemTags) {
    const variant = variantForTag(tag)
    if (!variant) continue
    if (available.includes(variant)) return variant
    const base = LOCALE_DEFINITIONS[variant].base
    const sibling = available.find((id) => LOCALE_DEFINITIONS[id].base === base)
    if (sibling) return sibling
  }
  return available.includes(DEFAULT_LOCALE) ? DEFAULT_LOCALE : (available[0] ?? DEFAULT_LOCALE)
}

/** Lookup order for a variant: itself, its base catalog, then English. */
export function fallbackChain(locale: UiLocale): string[] {
  if (locale === PSEUDO_LOCALE) return [PSEUDO_LOCALE, 'en']
  const base = LOCALE_DEFINITIONS[locale].base
  return [...new Set([locale, base, 'en'])]
}

export const MATCH_SYSTEM_FORMAT = 'match'

export function isValidFormatTag(tag: string): boolean {
  try {
    return Intl.NumberFormat.supportedLocalesOf([tag]).length > 0 && Boolean(parseTag(tag))
  } catch {
    return false
  }
}

/**
 * Number, date, and currency formats come from the region, not the catalog: a
 * user in Mexico reads `es-419` text with `es-MX` dates.
 */
export function resolveFormatLocale(regionalFormat: string, systemTags: readonly string[], locale: UiLocale): string {
  if (regionalFormat !== MATCH_SYSTEM_FORMAT && isValidFormatTag(regionalFormat)) return regionalFormat
  const system = systemTags.find(isValidFormatTag)
  if (system) return system
  return locale === PSEUDO_LOCALE ? 'en-US' : LOCALE_DEFINITIONS[locale].speech
}
