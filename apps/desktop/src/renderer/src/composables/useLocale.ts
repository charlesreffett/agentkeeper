import { computed } from 'vue'
import type { UiLocale } from '@shared/i18n/locales'
import { applyI18nState, formatters, i18nState } from '@/i18n'

export function useLocale() {
  return {
    state: i18nState,
    format: formatters,
    locale: computed(() => i18nState.value?.locale ?? 'en'),
    async setLocale(locale: UiLocale) {
      applyI18nState(await window.agentkeeper.i18n.setLocale(locale))
    },
    async setRegionalFormat(tag: string) {
      applyI18nState(await window.agentkeeper.i18n.setRegionalFormat(tag))
    },
    relaunch: () => window.agentkeeper.i18n.relaunch(),
  }
}
