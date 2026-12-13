import { computed, readonly, ref, type App } from 'vue'
import type { I18nState } from '@shared/ipc-contract'
import { PSEUDO_LOCALE } from '@shared/i18n/locales'
import { EN_MESSAGES, bindTranslate, createAppI18n, type MessageSchema } from '@shared/i18n/messages'
import { pseudoCatalog } from '@shared/i18n/pseudo'
import { createFormatters } from '@shared/i18n/format'

export const i18n = createAppI18n({ locale: 'en', includePseudo: false, development: import.meta.env.DEV })

/**
 * Typed translate for templates and scripts. It reads the global locale ref,
 * so templates re-render on language change.
 */
export const t = bindTranslate(() => i18n)

const state = ref<I18nState | null>(null)
const formatLocale = computed(() => state.value?.formatLocale ?? 'en-US')

export const i18nState = readonly(state)
/** Region-aware number, date, relative-time, and list formatters. */
export const formatters = computed(() => createFormatters(formatLocale.value))

export function applyI18nState(next: I18nState): void {
  // The pseudo-locale is built on demand so production startup skips it.
  if (next.locale === PSEUDO_LOCALE && !i18n.global.availableLocales.includes(PSEUDO_LOCALE)) {
    i18n.global.setLocaleMessage(PSEUDO_LOCALE, pseudoCatalog(EN_MESSAGES) as MessageSchema)
  }
  i18n.global.locale.value = next.locale
  document.documentElement.lang = next.locale === PSEUDO_LOCALE ? 'en' : next.locale
  state.value = next
}

/** Resolves the saved locale before mount so the first paint is already translated. */
export async function installI18n(app: App): Promise<void> {
  app.use(i18n)
  try {
    applyI18nState(await window.agentkeeper.i18n.getState())
  } catch (error) {
    console.warn('[i18n] falling back to English:', error)
  }
  window.agentkeeper.i18n.onChanged(applyI18nState)
}
