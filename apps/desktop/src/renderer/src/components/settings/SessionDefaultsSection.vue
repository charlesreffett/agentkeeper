<script setup lang="ts">
import { ref, watch } from 'vue'
import { Switch } from '@/components/ui/switch'
import { useRuntimeSettings } from '@/composables/useSettingsQuery'
import { useSettingsAutosave } from '@/composables/useSettingsAutosave'
import { LOCALE_DEFINITIONS, type LocaleId } from '@shared/i18n/locales'
import { DEFAULT_SESSION_LANGUAGE } from '@shared/session-language'
import type { RuntimeId } from '@shared/runtime-identity'
import type { RuntimeSettings } from '@shared/settings-ownership'
import { t } from '@/i18n'

const props = defineProps<{ runtimeId: RuntimeId }>()

type Draft = Pick<RuntimeSettings,
  'defaultUseWorktree' | 'gitSwitchWithoutSoftReject' | 'sessionExpiryEnabled' | 'sessionExpiryDays' |
  'composerPredictionsEnabled' | 'sessionOrchestrationEnabled' | 'defaultSessionLanguage'>

const { settings, saveSettings } = useRuntimeSettings(() => props.runtimeId)
const sessionLanguageIds = Object.keys(LOCALE_DEFINITIONS) as LocaleId[]
const draft = ref<Draft | null>(null)

watch(settings, (value) => {
  if (!value || draft.value) return
  draft.value = {
    defaultUseWorktree: value.defaultUseWorktree,
    gitSwitchWithoutSoftReject: value.gitSwitchWithoutSoftReject,
    sessionExpiryEnabled: value.sessionExpiryEnabled,
    sessionExpiryDays: value.sessionExpiryDays,
    composerPredictionsEnabled: value.composerPredictionsEnabled,
    sessionOrchestrationEnabled: value.sessionOrchestrationEnabled,
    defaultSessionLanguage: value.defaultSessionLanguage ?? DEFAULT_SESSION_LANGUAGE,
  }
}, { immediate: true })

useSettingsAutosave(draft, (value) => saveSettings({ ...value }))
</script>

<template>
  <div v-if="draft" class="space-y-6">
    <section class="space-y-3" aria-labelledby="session-defaults-heading">
      <h2 id="session-defaults-heading" class="text-sm font-semibold" :data-setting-key="'settings.general.sessionDefaults'">{{ t('settings.general.sessionDefaults') }}</h2>
      <div class="divide-y rounded-lg border">
        <label class="flex items-center gap-4 px-4 py-3">
          <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.general.useWorktree'">{{ t('settings.general.useWorktree') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.useWorktreeHint') }}</span></span>
          <Switch v-model="draft.defaultUseWorktree" :aria-label="t('settings.general.useWorktree')" />
        </label>
        <label class="flex items-center gap-4 px-4 py-3">
          <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.general.switchWithoutWarning'">{{ t('settings.general.switchWithoutWarning') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.switchWithoutWarningHint') }}</span></span>
          <Switch v-model="draft.gitSwitchWithoutSoftReject" :aria-label="t('settings.general.switchWithoutWarning')" />
        </label>
        <label class="flex items-center gap-4 px-4 py-3">
          <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.general.autoDelete'">{{ t('settings.general.autoDelete') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.autoDeleteHint') }}</span></span>
          <Switch v-model="draft.sessionExpiryEnabled" :aria-label="t('settings.general.autoDelete')" />
        </label>
        <label v-if="draft.sessionExpiryEnabled" class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
          <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.general.ageLimit'">{{ t('settings.general.ageLimit') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.ageLimitHint') }}</span></span>
          <select v-model="draft.sessionExpiryDays" class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-52">
            <option v-for="days in [1, 3, 7, 14, 21, 30]" :key="days" :value="days">{{ t('settings.general.days', {}, days) }}</option><option :value="null">{{ t('settings.general.never') }}</option>
          </select>
        </label>
        <label class="flex items-center gap-4 px-4 py-3"><span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.general.suggestedReplies'">{{ t('settings.general.suggestedReplies') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.suggestedRepliesHint') }}</span></span><Switch v-model="draft.composerPredictionsEnabled" :aria-label="t('settings.general.suggestedReplies')" /></label>
      <label class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium" :data-setting-key="'settings.language.sessionLanguage'">{{ t('settings.language.sessionLanguage') }}</span>
          <span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.language.sessionLanguageHint') }}</span>
        </span>
        <select
          v-model="draft.defaultSessionLanguage"
          class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-60"
        >
          <option value="app">{{ t('settings.language.sessionLanguageApp') }}</option>
          <option v-for="id in sessionLanguageIds" :key="id" :value="id">{{ LOCALE_DEFINITIONS[id].endonym }}</option>
          <option value="none">{{ t('settings.language.sessionLanguageNone') }}</option>
        </select>
      </label>
      </div>
    </section>

    <section class="space-y-3" aria-labelledby="experimental-heading">
      <h2 id="experimental-heading" class="text-sm font-semibold" :data-setting-key="'settings.general.experimental'">{{ t('settings.general.experimental') }}</h2>
      <div class="rounded-lg border">
        <label class="flex items-center gap-4 px-4 py-3">
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-medium" :data-setting-key="'settings.general.sessionOrchestration'">{{ t('settings.general.sessionOrchestration') }}</span>
            <span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.sessionOrchestrationHint') }}</span>
          </span>
          <Switch v-model="draft.sessionOrchestrationEnabled" :aria-label="t('settings.general.sessionOrchestration')" />
        </label>
      </div>
    </section>
  </div>
  <p v-else class="text-sm text-muted-foreground">{{ t('settings.common.loading') }}</p>
</template>
