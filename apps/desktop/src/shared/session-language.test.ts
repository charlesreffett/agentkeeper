import { describe, expect, it } from 'vitest'
import { LOCALE_DEFINITIONS, type LocaleId } from './i18n/locales'
import {
  isSessionLanguageSetting,
  resolveResponseLanguage,
  responseLanguageInstruction,
  responseLanguageNote,
  sessionSpeechLocale,
  stripSessionNote,
} from './session-language'

describe('resolveResponseLanguage', () => {
  it('follows the app language for the app setting', () => {
    expect(resolveResponseLanguage(undefined, 'app', 'es-419')).toBe('es-419')
    expect(resolveResponseLanguage('app', 'none', 'uk')).toBe('uk')
  })

  it('maps the pseudo-locale to English', () => {
    expect(resolveResponseLanguage(undefined, 'app', 'en-XA')).toBe('en')
  })

  it('prefers a valid request over the default', () => {
    expect(resolveResponseLanguage('fr-CA', 'ru', 'en')).toBe('fr-CA')
    expect(resolveResponseLanguage('none', 'ru', 'en')).toBe('none')
  })

  it('ignores an unknown request', () => {
    expect(resolveResponseLanguage('de' as never, 'ru', 'en')).toBe('ru')
  })

  it('validates settings values', () => {
    expect(isSessionLanguageSetting('app')).toBe(true)
    expect(isSessionLanguageSetting('es-ES')).toBe(true)
    expect(isSessionLanguageSetting('es')).toBe(false)
  })
})

describe('responseLanguageInstruction', () => {
  it('names every variant in English, never by code alone', () => {
    for (const id of Object.keys(LOCALE_DEFINITIONS) as LocaleId[]) {
      const instruction = responseLanguageInstruction(id)!
      expect(instruction).toContain(`Reply to the user in ${LOCALE_DEFINITIONS[id].englishName} unless`)
      expect(instruction).not.toContain(`in ${id} `)
    }
  })

  it('distinguishes regional variants', () => {
    expect(responseLanguageInstruction('es-ES')).toContain('European Spanish')
    expect(responseLanguageInstruction('es-419')).toContain('Latin American Spanish')
    expect(responseLanguageInstruction('en-GB')).toContain('British English')
  })

  it('adds nothing for none or a session from before languages', () => {
    expect(responseLanguageInstruction('none')).toBeNull()
    expect(responseLanguageInstruction(null)).toBeNull()
  })
})

describe('session notes', () => {
  it('round-trips through stripSessionNote', () => {
    expect(stripSessionNote(responseLanguageNote('uk') + 'hello')).toBe('hello')
    expect(stripSessionNote(responseLanguageNote('none'))).toBe('')
  })

  it('leaves ordinary text alone', () => {
    expect(stripSessionNote('<agentkeeper-session-note> typed by the user')).toBe('<agentkeeper-session-note> typed by the user')
    expect(stripSessionNote('hello')).toBe('hello')
  })
})

describe('sessionSpeechLocale', () => {
  it('uses the session language, else the app language', () => {
    expect(sessionSpeechLocale('es-419', 'en')).toBe('es-MX')
    expect(sessionSpeechLocale('none', 'fr-CA')).toBe('fr-CA')
    expect(sessionSpeechLocale(null, 'uk')).toBe('uk-UA')
  })
})
