import { bindTranslate, createAppI18n } from './messages'

const english = createAppI18n({ locale: 'en', includePseudo: false, development: false })

/** English `t` for unit tests of code that takes a Translate parameter. */
export const englishT = bindTranslate(() => english)
