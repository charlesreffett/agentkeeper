import { describe, expect, it } from 'vitest'
import { createPluginTranslator, formatRelativeTime, localizeManifest, manifestStringKeys, pluginLocaleChain, resolveManifestString } from './l10n'

const catalogs = {
  en: { hello: 'Hello, {name}', files: { one: '{count} file', other: '{count} files' }, only: 'English only' },
  ru: { hello: 'Привет, {name}', files: { one: '{count} файл', few: '{count} файла', many: '{count} файлов', other: '{count} файла' } },
  'es-419': { hello: 'Hola, {name}' },
}

describe('pluginLocaleChain', () => {
  it('walks variant, base, then English', () => {
    expect(pluginLocaleChain('fr-CA')).toEqual(['fr-CA', 'fr', 'en'])
    expect(pluginLocaleChain('en')).toEqual(['en'])
  })
})

describe('createPluginTranslator', () => {
  it('interpolates and falls back to English per key', () => {
    const { t } = createPluginTranslator(catalogs, { language: 'ru', format: 'ru-RU' })
    expect(t('hello', { name: 'Аня' })).toBe('Привет, Аня')
    expect(t('only')).toBe('English only')
  })

  it('chooses CLDR plural forms and formats counts for the region', () => {
    const ru = createPluginTranslator(catalogs, { language: 'ru', format: 'ru-RU' })
    expect(ru.t('files', { count: 1 })).toBe('1 файл')
    expect(ru.t('files', { count: 3 })).toBe('3 файла')
    expect(ru.t('files', { count: 5 })).toBe('5 файлов')
    const en = createPluginTranslator(catalogs, { language: 'en', format: 'de-DE' })
    expect(en.t('files', { count: 1200 })).toBe('1.200 files')
  })

  it('uses a variant catalog, then its base, then English', () => {
    expect(createPluginTranslator(catalogs, { language: 'es-419', format: 'es-MX' }).t('hello', { name: 'Ana' })).toBe('Hola, Ana')
    expect(createPluginTranslator(catalogs, { language: 'uk', format: 'uk-UA' }).t('hello', { name: 'Оля' })).toBe('Hello, Оля')
  })

  it('pseudo-localizes English for the development locale', () => {
    expect(createPluginTranslator(catalogs, { language: 'en-XA', format: 'en-US' }).t('only')).toBe('⟦Éñĝlîšh öñlý⟧')
  })
})

describe('formatRelativeTime', () => {
  it('uses the regional format', () => {
    const now = Date.UTC(2026, 0, 10)
    expect(formatRelativeTime(now - 5 * 60_000, { language: 'en', format: 'en-US' }, now)).toBe('5 min. ago')
    expect(formatRelativeTime(now - 2 * 86_400_000, { language: 'en', format: 'en-US' }, now)).toBe('2 days ago')
  })
})

describe('manifest strings', () => {
  const manifest = {
    description: '%description%',
    contributes: { navigation: [{ id: 'n', label: '%nav%' }], settings: [{ id: 's', label: 'Literal' }], routes: [] },
    settings_schema: { type: 'object' as const, properties: { email: { type: 'string' as const, title: '%email%', description: 'Plain' } } },
  }

  it('resolves along the catalog chain and keeps unknown keys literal', () => {
    expect(resolveManifestString('%nav%', [{}, { nav: 'Pulls' }])).toBe('Pulls')
    expect(resolveManifestString('%missing%', [{ nav: 'Pulls' }])).toBe('%missing%')
    expect(resolveManifestString('Plain', [{ Plain: 'x' }])).toBe('Plain')
  })

  it('localizes display fields only', () => {
    const localized = localizeManifest(manifest, [{ description: 'Desc', nav: 'Nav' }])
    expect(localized.description).toBe('Desc')
    expect(localized.contributes.navigation[0]).toEqual({ id: 'n', label: 'Nav' })
    expect(localized.contributes.settings[0]!.label).toBe('Literal')
    expect(manifestStringKeys(manifest)).toEqual(['description', 'nav', 'email'])
    expect(localizeManifest(manifest, [{ email: 'E-mail' }]).settings_schema.properties.email).toEqual({ type: 'string', title: 'E-mail', description: 'Plain' })
  })
})
