import { describe, expect, it } from 'vitest'
import { fallbackChain, matchSystemLocale, resolveFormatLocale, speechLocale, variantForTag, type LocaleId } from './locales'

const ALL: LocaleId[] = ['en', 'en-GB', 'ru', 'uk', 'es-ES', 'es-419', 'fr', 'fr-CA']

describe('variantForTag', () => {
  it.each([
    ['en-US', 'en'], ['en-CA', 'en'], ['en', 'en'], ['en-GB', 'en-GB'], ['en-AU', 'en-GB'], ['en-IN', 'en-GB'],
    ['ru-RU', 'ru'], ['ru-KZ', 'ru'], ['uk-UA', 'uk'],
    ['es-ES', 'es-ES'], ['es', 'es-ES'], ['es-MX', 'es-419'], ['es-419', 'es-419'], ['es-US', 'es-419'],
    ['fr-FR', 'fr'], ['fr-BE', 'fr'], ['fr-CH', 'fr'], ['fr-CA', 'fr-CA'], ['en_GB', 'en-GB'],
  ])('%s → %s', (tag, expected) => {
    expect(variantForTag(tag)).toBe(expected)
  })

  it('ignores unsupported and malformed tags', () => {
    expect(variantForTag('de-DE')).toBeNull()
    expect(variantForTag('not a tag')).toBeNull()
  })
})

describe('matchSystemLocale', () => {
  it('takes the first supported system language', () => {
    expect(matchSystemLocale(['de-DE', 'uk-UA', 'en-US'], ALL)).toBe('uk')
  })

  it('falls back to a shipped sibling before the next system language', () => {
    expect(matchSystemLocale(['es-MX', 'en-US'], ['en', 'es-ES'])).toBe('es-ES')
    expect(matchSystemLocale(['en-AU'], ['en'])).toBe('en')
  })

  it('uses English when nothing matches', () => {
    expect(matchSystemLocale(['ja-JP'], ALL)).toBe('en')
    expect(matchSystemLocale([], ['en'])).toBe('en')
  })
})

describe('fallbackChain', () => {
  it('goes variant → base → English and never crosses languages', () => {
    expect(fallbackChain('es-419')).toEqual(['es-419', 'es', 'en'])
    expect(fallbackChain('fr-CA')).toEqual(['fr-CA', 'fr', 'en'])
    expect(fallbackChain('en-GB')).toEqual(['en-GB', 'en'])
    expect(fallbackChain('uk')).toEqual(['uk', 'en'])
  })
})

describe('resolveFormatLocale', () => {
  it('follows the system region when set to match', () => {
    expect(resolveFormatLocale('match', ['es-MX', 'en-US'], 'es-419')).toBe('es-MX')
  })

  it('prefers an explicit region', () => {
    expect(resolveFormatLocale('fr-CH', ['en-US'], 'fr')).toBe('fr-CH')
  })

  it('falls back to the catalog speech region without system languages', () => {
    expect(resolveFormatLocale('match', [], 'uk')).toBe('uk-UA')
  })
})

describe('speechLocale', () => {
  it('uses the supported speech region for each shipped language', () => {
    expect(speechLocale('ru')).toBe('ru-RU')
    expect(speechLocale('uk')).toBe('uk-UA')
    expect(speechLocale('es-ES')).toBe('es-ES')
    expect(speechLocale('es-419')).toBe('es-MX')
    expect(speechLocale('fr')).toBe('fr-FR')
    expect(speechLocale('fr-CA')).toBe('fr-CA')
    expect(speechLocale('en-XA')).toBe('en-US')
  })
})
