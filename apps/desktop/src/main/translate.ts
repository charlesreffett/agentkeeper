import { bindTranslate, createAppI18n } from '../shared/i18n/messages'

type I18nInstance = ReturnType<typeof createAppI18n>

let provider: (() => I18nInstance) | null = null
let english: I18nInstance | null = null

// Main modules translate errors at throw time. Kept free of `electron` so
// they stay importable from unit tests, which then get English.
export function provideI18n(get: () => I18nInstance): void {
  provider = get
}

export const t = bindTranslate(() => provider?.() ?? (english ??= createAppI18n({ locale: 'en', includePseudo: false, development: false })))

/** Invariant violations: not user-actionable, kept in English so reports stay searchable. */
export class InternalError extends Error {
  override name = 'InternalError'
}
