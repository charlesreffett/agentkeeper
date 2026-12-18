import { LOCALE_DEFINITIONS, isLocaleId, speechLocale, type LocaleId, type UiLocale } from './i18n/locales'

/** What a session asks the model to reply in. `'none'` adds no instruction. */
export type ResponseLanguage = LocaleId | 'none'
/** The Settings default; `'app'` resolves to the UI language at each launch. */
export type SessionLanguageSetting = ResponseLanguage | 'app'

export const DEFAULT_SESSION_LANGUAGE: SessionLanguageSetting = 'app'

export function isResponseLanguage(value: unknown): value is ResponseLanguage {
  return value === 'none' || isLocaleId(value)
}

export function isSessionLanguageSetting(value: unknown): value is SessionLanguageSetting {
  return value === 'app' || isResponseLanguage(value)
}

/** Resolved once at launch and stored, so a later app-language change leaves the session alone. */
export function resolveResponseLanguage(
  requested: SessionLanguageSetting | null | undefined,
  fallback: SessionLanguageSetting,
  appLocale: UiLocale,
): ResponseLanguage {
  const setting = isSessionLanguageSetting(requested) ? requested : fallback
  if (setting !== 'app') return setting
  return isLocaleId(appLocale) ? appLocale : 'en'
}

// Always the English variant name: the variant decides spelling, vocabulary,
// and forms of address, which a bare locale code conveys poorly.
export function responseLanguageInstruction(language: ResponseLanguage | null | undefined): string | null {
  if (!language || language === 'none') return null
  const name = LOCALE_DEFINITIONS[language].englishName
  return `Reply to the user in ${name} unless they ask for another language. ` +
    'Keep code, identifiers, commit messages, and branch names in the project\'s existing conventions. ' +
    `Plan titles and step text are shown to the user, so write them in ${name} too.`
}

export function responseLanguageNote(language: ResponseLanguage): string {
  const instruction = responseLanguageInstruction(language)
    ?? 'The session no longer has a reply-language preference. Reply in whatever language fits the conversation.'
  return sessionNote(`The user changed this session's reply language. ${instruction}`)
}

const NOTE_START = '<agentkeeper-session-note>'
const NOTE_END = '</agentkeeper-session-note>'

export function sessionNote(instruction: string): string {
  return `${NOTE_START}\n${instruction}\n${NOTE_END}\n\n`
}

/** Remove app guidance so the transcript shows what the user typed. */
export function stripSessionNote(text: string): string {
  while (text.startsWith(NOTE_START)) {
    const end = text.indexOf(NOTE_END)
    if (end < 0) break
    text = text.slice(end + NOTE_END.length).replace(/^\n{1,2}/, '')
  }
  return text
}

/** Speech locale for read-aloud: the session's language when it names one, else the app's. */
export function sessionSpeechLocale(language: ResponseLanguage | null | undefined, appLocale: UiLocale): string {
  return language && language !== 'none' ? LOCALE_DEFINITIONS[language].speech : speechLocale(appLocale)
}
