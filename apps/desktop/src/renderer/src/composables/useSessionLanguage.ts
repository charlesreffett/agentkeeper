import { computed, type MaybeRefOrGetter } from 'vue'
import { LOCALE_DEFINITIONS, type LocaleId } from '@shared/i18n/locales'
import { resolveResponseLanguage, sessionSpeechLocale, type ResponseLanguage } from '@shared/session-language'
import type { SessionControlOption } from '@/components/SessionControlPicker.vue'
import type { RuntimeId } from '@shared/runtime-identity'
import { useRuntimeSettings, useSettingsQuery } from '@/composables/useSettingsQuery'
import { i18nState, t } from '@/i18n'

export function useSessionLanguage(runtimeId: MaybeRefOrGetter<RuntimeId>) {
  const { settings } = useSettingsQuery()
  const { settings: runtimeSettings } = useRuntimeSettings(runtimeId)

  /** What a session launched now would get. */
  const defaultLanguage = computed<ResponseLanguage>(() =>
    resolveResponseLanguage(undefined, runtimeSettings.value?.defaultSessionLanguage ?? 'app', settings.value?.locale ?? 'en'))

  // Endonyms, as in the app-language picker, so each speaker finds their own.
  const languageOptions = computed<SessionControlOption[]>(() => [
    ...(Object.keys(LOCALE_DEFINITIONS) as LocaleId[]).map((id) => ({
      value: id,
      label: LOCALE_DEFINITIONS[id].endonym,
      isDefault: id === defaultLanguage.value,
    })),
    {
      value: 'none',
      label: t('sessions.language.none'),
      description: t('sessions.language.noneDescription'),
      isDefault: defaultLanguage.value === 'none',
    },
  ])

  /**
   * The language a session replies in. `undefined` means the main process
   * resolved the default at launch; `null` is a session from before session
   * languages, which has no instruction.
   */
  function effectiveLanguage(value: ResponseLanguage | null | undefined): ResponseLanguage {
    return value === undefined ? defaultLanguage.value : value ?? 'none'
  }

  /** Read-aloud locale for a session: its reply language, else the app's. */
  function speechLocaleFor(language: ResponseLanguage): string {
    return sessionSpeechLocale(language, i18nState.value?.locale ?? 'en')
  }

  return { defaultLanguage, languageOptions, effectiveLanguage, speechLocaleFor }
}
