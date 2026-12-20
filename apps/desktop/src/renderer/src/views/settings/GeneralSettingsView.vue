<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import type { AppSettings } from '@shared/ipc-contract'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import LanguageSettingsSection from '@/components/settings/LanguageSettingsSection.vue'
import { useSettingsQuery } from '@/composables/useSettingsQuery'
import { useSettingsLeavePrompt } from '@/composables/useSettingsLeavePrompt'
import { NOTIFICATION_SOUND_VALUES, playNotificationSound } from '@/lib/notificationSound'
import { t } from '@/i18n'

type GeneralDraft = Pick<AppSettings,
  'defaultUseWorktree' | 'gitSwitchWithoutSoftReject' | 'sessionExpiryEnabled' |
  'sessionExpiryDays' | 'notificationAttentionOnly' | 'notifications' | 'notificationSound' |
  'autoOpenDiff' | 'composerPredictionsEnabled' | 'midTurnDelivery' | 'sessionOrchestrationEnabled'>

const { settings: storedSettings, saveSettings } = useSettingsQuery()
const draft = ref<GeneralDraft | null>(null)
const baseline = ref<GeneralDraft | null>(null)
const saving = ref(false)
const isMac = /Mac/i.test(navigator.platform)

const alternateDeliveryShortcut = computed(() => {
  return `${isMac ? t('sessions.composer.keyCommand') : t('sessions.composer.keyControl')}+${t('sessions.composer.keyEnter')}`
})

function selectGeneral(settings: AppSettings): GeneralDraft {
  return {
    defaultUseWorktree: settings.defaultUseWorktree,
    gitSwitchWithoutSoftReject: settings.gitSwitchWithoutSoftReject,
    sessionExpiryEnabled: settings.sessionExpiryEnabled,
    sessionExpiryDays: settings.sessionExpiryDays,
    notifications: settings.notifications,
    notificationAttentionOnly: settings.notificationAttentionOnly,
    notificationSound: settings.notificationSound,
    autoOpenDiff: settings.autoOpenDiff,
    composerPredictionsEnabled: settings.composerPredictionsEnabled,
    sessionOrchestrationEnabled: settings.sessionOrchestrationEnabled,
    midTurnDelivery: settings.midTurnDelivery,
  }
}

watch(storedSettings, (value) => {
  if (!value || draft.value) return
  draft.value = selectGeneral(value)
  baseline.value = selectGeneral(value)
}, { immediate: true })

const isDirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(baseline.value))

async function save() {
  if (!draft.value || !isDirty.value) return
  saving.value = true
  try {
    await saveSettings({ ...draft.value })
    baseline.value = { ...draft.value }
    toast.success(t('settings.general.saved'))
  } finally {
    saving.value = false
  }
}

function discard() {
  if (baseline.value) draft.value = { ...baseline.value }
}

useSettingsLeavePrompt(isDirty, save)
</script>

<template>
  <SettingsPage :title="t('settings.sections.general')" :description="t('settings.general.description')">
    <LanguageSettingsSection />
    <template v-if="draft">
      <section class="space-y-3" aria-labelledby="session-defaults-heading">
        <h2 id="session-defaults-heading" class="text-sm font-semibold">{{ t('settings.general.sessionDefaults') }}</h2>
        <div class="divide-y rounded-lg border">
          <label class="flex items-center gap-4 px-4 py-3">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium">{{ t('settings.general.useWorktree') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.useWorktreeHint') }}</span></span>
            <Switch v-model="draft.defaultUseWorktree" :aria-label="t('settings.general.useWorktree')" />
          </label>
          <label class="flex items-center gap-4 px-4 py-3">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium">{{ t('settings.general.switchWithoutWarning') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.switchWithoutWarningHint') }}</span></span>
            <Switch v-model="draft.gitSwitchWithoutSoftReject" :aria-label="t('settings.general.switchWithoutWarning')" />
          </label>
          <label class="flex items-center gap-4 px-4 py-3">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium">{{ t('settings.general.autoDelete') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.autoDeleteHint') }}</span></span>
            <Switch v-model="draft.sessionExpiryEnabled" :aria-label="t('settings.general.autoDelete')" />
          </label>
          <label v-if="draft.sessionExpiryEnabled" class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium">{{ t('settings.general.ageLimit') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.ageLimitHint') }}</span></span>
            <select v-model="draft.sessionExpiryDays" class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-52">
              <option v-for="days in [1, 3, 7, 14, 21, 30]" :key="days" :value="days">{{ t('settings.general.days', {}, days) }}</option><option :value="null">{{ t('settings.general.never') }}</option>
            </select>
          </label>
          <label class="flex items-center gap-4 px-4 py-3"><span class="min-w-0 flex-1"><span class="block text-sm font-medium">{{ t('settings.general.autoOpenDiff') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.autoOpenDiffHint') }}</span></span><Switch v-model="draft.autoOpenDiff" :aria-label="t('settings.general.autoOpenDiff')" /></label>
        </div>
      </section>

      <section class="space-y-3" aria-labelledby="experimental-heading">
        <h2 id="experimental-heading" class="text-sm font-semibold">{{ t('settings.general.experimental') }}</h2>
        <div class="rounded-lg border">
          <label class="flex items-center gap-4 px-4 py-3">
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-medium">{{ t('settings.general.sessionOrchestration') }}</span>
              <span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.sessionOrchestrationHint') }}</span>
            </span>
            <Switch v-model="draft.sessionOrchestrationEnabled" :aria-label="t('settings.general.sessionOrchestration')" />
          </label>
        </div>
      </section>

      <section class="space-y-3" aria-labelledby="notifications-heading">
        <h2 id="notifications-heading" class="text-sm font-semibold">{{ t('settings.general.notifications') }}</h2>
        <div class="divide-y rounded-lg border">
          <label class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium">{{ t('settings.general.sessionNotifications') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.sessionNotificationsHint') }}</span></span>
            <select v-model="draft.notifications" class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-60">
              <option value="all">{{ t('settings.general.notify.all') }}</option><option value="notification-only">{{ t('settings.general.notify.notificationOnly') }}</option><option value="sound-only">{{ t('settings.general.notify.soundOnly') }}</option><option value="toast">{{ t('settings.general.notify.toast') }}</option><option value="disabled">{{ t('settings.general.notify.disabled') }}</option>
            </select>
          </label>
          <label class="flex items-center gap-4 px-4 py-3">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium">{{ t('settings.general.attentionOnly') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.attentionOnlyHint') }}</span></span>
            <Switch v-model="draft.notificationAttentionOnly" :aria-label="t('settings.general.attentionOnly')" />
          </label>
          <div v-if="draft.notifications === 'all' || draft.notifications === 'sound-only'" class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <div class="min-w-0 flex-1"><p class="text-sm font-medium">{{ t('settings.general.sound') }}</p><p class="mt-0.5 text-xs text-muted-foreground">{{ t('settings.general.soundHint') }}</p></div>
            <div class="flex gap-2"><select v-model="draft.notificationSound" :aria-label="t('settings.general.sound')" class="min-w-36 rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><option v-for="sound in NOTIFICATION_SOUND_VALUES" :key="sound" :value="sound">{{ t(`settings.general.sounds.${sound}`) }}</option></select><Button size="sm" variant="outline" @click="playNotificationSound(draft.notificationSound)">{{ t('settings.common.preview') }}</Button></div>
          </div>
        </div>
      </section>

      <section class="space-y-3" aria-labelledby="message-heading">
        <h2 id="message-heading" class="text-sm font-semibold">{{ t('settings.general.messageSending') }}</h2>
        <div class="divide-y rounded-lg border">
          <label class="flex items-center gap-4 px-4 py-3"><span class="min-w-0 flex-1"><span class="block text-sm font-medium">{{ t('settings.general.suggestedReplies') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.suggestedRepliesHint') }}</span></span><Switch v-model="draft.composerPredictionsEnabled" :aria-label="t('settings.general.suggestedReplies')" /></label>
          <fieldset class="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
            <legend class="sr-only">{{ t('settings.general.deliveryLegend') }}</legend>
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-medium">{{ t('settings.general.whileWorking') }}</span>
              <span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.whileWorkingHint', { shortcut: alternateDeliveryShortcut }) }}</span>
            </span>
            <div class="grid w-full grid-cols-2 gap-2 sm:w-auto">
              <label class="flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-input px-3 text-sm focus-within:ring-2 focus-within:ring-ring">
                <input v-model="draft.midTurnDelivery" type="radio" name="mid-turn-delivery" value="queue" class="accent-primary" />
                {{ t('settings.general.queue') }}
              </label>
              <label class="flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-input px-3 text-sm focus-within:ring-2 focus-within:ring-ring">
                <input v-model="draft.midTurnDelivery" type="radio" name="mid-turn-delivery" value="steer" class="accent-primary" />
                {{ t('settings.general.steer') }}
              </label>
            </div>
          </fieldset>
        </div>
      </section>
    </template>
    <p v-else class="text-sm text-muted-foreground">{{ t('settings.common.loading') }}</p>

    <template #footer>
      <footer class="flex shrink-0 items-center justify-end gap-2 border-t bg-background px-4 py-3 sm:px-6">
        <Button variant="ghost" size="sm" :disabled="!isDirty || saving" @click="discard">{{ t('settings.common.discard') }}</Button>
        <Button size="sm" :disabled="!isDirty || saving" @click="save">{{ saving ? t('settings.common.saving') : t('settings.common.save') }}</Button>
      </footer>
    </template>
  </SettingsPage>
</template>
