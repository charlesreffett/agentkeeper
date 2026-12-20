<script setup lang="ts">
import { computed } from 'vue'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { useLocale } from '@/composables/useLocale'
import { t } from '@/i18n'
import { LOCALE_DEFINITIONS, MATCH_SYSTEM_FORMAT, isValidFormatTag, type LocaleId, type UiLocale } from '@shared/i18n/locales'
import { createFormatters } from '@shared/i18n/format'
import { DEFAULT_SESSION_LANGUAGE, type SessionLanguageSetting } from '@shared/session-language'
import { useSettingsQuery } from '@/composables/useSettingsQuery'

const { state, format, setLocale, setRegionalFormat, relaunch } = useLocale()
const { settings, saveSettings } = useSettingsQuery()
const sessionLanguageIds = Object.keys(LOCALE_DEFINITIONS) as LocaleId[]

// Regions people pick most often for the shipped and planned languages. The
// system tag is always added, so an unlisted region still round-trips.
const COMMON_FORMAT_TAGS = [
  'en-US', 'en-GB', 'en-CA', 'en-AU', 'en-NZ', 'en-IE', 'en-IN', 'en-ZA',
  'ru-RU', 'ru-BY', 'ru-KZ', 'uk-UA',
  'es-ES', 'es-MX', 'es-AR', 'es-CO', 'es-CL', 'es-PE', 'es-US', 'es-419',
  'fr-FR', 'fr-CA', 'fr-BE', 'fr-CH', 'fr-LU',
  'de-DE', 'de-AT', 'de-CH', 'it-IT', 'pt-BR', 'pt-PT', 'nl-NL', 'pl-PL', 'sv-SE', 'tr-TR',
  'ja-JP', 'ko-KR', 'zh-CN', 'zh-TW',
]

const systemFormatTag = computed(() => state.value?.systemLanguages.find(isValidFormatTag) ?? 'en-US')

const displayNames = computed(() => {
  try {
    return new Intl.DisplayNames([state.value?.locale === 'en-XA' ? 'en' : (state.value?.locale ?? 'en')], { type: 'language' })
  } catch {
    return null
  }
})

const formatOptions = computed(() => {
  const tags = new Set([systemFormatTag.value, ...COMMON_FORMAT_TAGS])
  if (state.value && state.value.regionalFormat !== MATCH_SYSTEM_FORMAT) tags.add(state.value.regionalFormat)
  return [...tags]
    .map((tag) => ({ tag, label: `${displayNames.value?.of(tag) ?? tag} (${tag})` }))
    .sort((a, b) => a.label.localeCompare(b.label, state.value?.formatLocale))
})

const preview = computed(() => {
  const f = format.value
  const sample = new Date(Date.UTC(2026, 2, 14, 15, 30))
  return [f.dateTime(sample, { dateStyle: 'full', timeStyle: 'short' }), f.number(1234567.891), f.currency(1234.5)].join(' · ')
})

const systemPreview = computed(() => createFormatters(systemFormatTag.value).date(new Date(), { dateStyle: 'short' }))

async function onLocaleChange(event: Event) {
  const value = (event.target as HTMLSelectElement).value as UiLocale
  await setLocale(value)
  toast.success(t('settings.language.changed'))
}

async function onSessionLanguageChange(event: Event) {
  await saveSettings({ defaultSessionLanguage: (event.target as HTMLSelectElement).value as SessionLanguageSetting })
  toast.success(t('settings.language.sessionLanguageChanged'))
}

async function onFormatChange(event: Event) {
  await setRegionalFormat((event.target as HTMLSelectElement).value)
  toast.success(t('settings.language.formatChanged'))
}
</script>

<template>
  <section v-if="state" class="space-y-3" aria-labelledby="language-heading">
    <h2 id="language-heading" class="text-sm font-semibold" :data-setting-key="'settings.language.heading'">{{ t('settings.language.heading') }}</h2>
    <div class="divide-y rounded-lg border">
      <label class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium" :data-setting-key="'settings.language.language'">{{ t('settings.language.language') }}</span>
          <span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.language.languageHint') }}</span>
        </span>
        <select
          :value="state.locale"
          class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-60"
          @change="onLocaleChange"
        >
          <!-- Endonyms stay untranslated so a user stuck in the wrong language can find their own. -->
          <option v-for="option in state.available" :key="option.id" :value="option.id">{{ option.endonym }}</option>
        </select>
      </label>
      <label class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium" :data-setting-key="'settings.language.regionalFormat'">{{ t('settings.language.regionalFormat') }}</span>
          <span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.language.regionalFormatHint') }}</span>
        </span>
        <select
          :value="state.regionalFormat"
          class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-60"
          @change="onFormatChange"
        >
          <option :value="MATCH_SYSTEM_FORMAT">{{ t('settings.language.matchSystem', { tag: `${systemFormatTag}, ${systemPreview}` }) }}</option>
          <option v-for="option in formatOptions" :key="option.tag" :value="option.tag">{{ option.label }}</option>
        </select>
      </label>
      <p class="px-4 py-3 text-xs text-muted-foreground">{{ t('settings.language.preview', { sample: preview }) }}</p>
      <label class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium" :data-setting-key="'settings.language.sessionLanguage'">{{ t('settings.language.sessionLanguage') }}</span>
          <span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.language.sessionLanguageHint') }}</span>
        </span>
        <select
          :value="settings?.defaultSessionLanguage ?? DEFAULT_SESSION_LANGUAGE"
          :disabled="!settings"
          class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-60"
          @change="onSessionLanguageChange"
        >
          <option value="app">{{ t('settings.language.sessionLanguageApp') }}</option>
          <option v-for="id in sessionLanguageIds" :key="id" :value="id">{{ LOCALE_DEFINITIONS[id].endonym }}</option>
          <option value="none">{{ t('settings.language.sessionLanguageNone') }}</option>
        </select>
      </label>
      <div v-if="state.restartPending" class="flex items-center gap-3 px-4 py-3">
        <p class="min-w-0 flex-1 text-xs text-muted-foreground">{{ t('settings.language.restartNotice') }}</p>
        <Button size="sm" variant="outline" @click="relaunch">{{ t('settings.language.restartNow') }}</Button>
      </div>
    </div>
  </section>
</template>
