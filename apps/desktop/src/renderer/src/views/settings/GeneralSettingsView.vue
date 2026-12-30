<script setup lang="ts">
import { shortcutLabel } from '@/composables/useShortcuts'
import { computed, ref, watch } from 'vue'
import type { ClientSettings } from '@shared/settings-ownership'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import RuntimeSettings from '@/components/settings/RuntimeSettings.vue'
import SessionDefaultsSection from '@/components/settings/SessionDefaultsSection.vue'
import MutedNotifications from '@/components/settings/MutedNotifications.vue'
import LanguageSettingsSection from '@/components/settings/LanguageSettingsSection.vue'
import BackgroundRuntimeSection from '@/components/settings/BackgroundRuntimeSection.vue'
import RuntimeConnectionSection from '@/components/settings/RuntimeConnectionSection.vue'
import LinkedMachinesSection from '@/components/settings/LinkedMachinesSection.vue'
import { useSettingsQuery } from '@/composables/useSettingsQuery'
import { useSettingsAutosave } from '@/composables/useSettingsAutosave'
import { NOTIFICATION_SOUND_VALUES, playNotificationSound } from '@/lib/notificationSound'
import { t } from '@/i18n'

type GeneralDraft = Pick<ClientSettings,
  'notificationAttentionOnly' | 'notificationBadge' | 'notifications' | 'notificationSound' | 'autoOpenDiff' | 'midTurnDelivery'>

const { settings: storedSettings, saveSettings } = useSettingsQuery()
const draft = ref<GeneralDraft | null>(null)
const alternateDeliveryShortcut = computed(() => shortcutLabel('delivery'))

function selectGeneral(settings: ClientSettings): GeneralDraft {
  return {
    notifications: settings.notifications,
    notificationAttentionOnly: settings.notificationAttentionOnly,
    notificationSound: settings.notificationSound,
    notificationBadge: settings.notificationBadge,
    autoOpenDiff: settings.autoOpenDiff,
    midTurnDelivery: settings.midTurnDelivery,
  }
}

watch(storedSettings, (value) => {
  if (!value || draft.value) return
  draft.value = selectGeneral(value)
}, { immediate: true })

useSettingsAutosave(draft, (value) => saveSettings({ ...value }))
</script>

<template>
  <SettingsPage :title="t('settings.sections.general')" :description="t('settings.general.description')">
    <RuntimeConnectionSection />
    <LinkedMachinesSection />
    <BackgroundRuntimeSection />
    <LanguageSettingsSection />
    <template v-if="draft">
      <section class="space-y-3" aria-labelledby="notifications-heading">
        <h2 id="notifications-heading" class="text-sm font-semibold" :data-setting-key="'settings.general.notifications'">{{ t('settings.general.notifications') }}</h2>
        <div class="divide-y rounded-lg border">
          <label class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.general.sessionNotifications'">{{ t('settings.general.sessionNotifications') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.sessionNotificationsHint') }}</span></span>
            <select v-model="draft.notifications" class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-60">
              <option value="all">{{ t('settings.general.notify.all') }}</option><option value="notification-only">{{ t('settings.general.notify.notificationOnly') }}</option><option value="sound-only">{{ t('settings.general.notify.soundOnly') }}</option><option value="toast">{{ t('settings.general.notify.toast') }}</option><option value="disabled">{{ t('settings.general.notify.disabled') }}</option>
            </select>
          </label>
          <label class="flex items-center gap-4 px-4 py-3">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.general.attentionOnly'">{{ t('settings.general.attentionOnly') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.attentionOnlyHint') }}</span></span>
            <Switch v-model="draft.notificationAttentionOnly" :aria-label="t('settings.general.attentionOnly')" />
          </label>
          <div v-if="draft.notifications === 'all' || draft.notifications === 'sound-only'" class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <div class="min-w-0 flex-1"><p class="text-sm font-medium" :data-setting-key="'settings.general.sound'">{{ t('settings.general.sound') }}</p><p class="mt-0.5 text-xs text-muted-foreground">{{ t('settings.general.soundHint') }}</p></div>
            <div class="flex gap-2"><select v-model="draft.notificationSound" :aria-label="t('settings.general.sound')" class="min-w-36 rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><option v-for="sound in NOTIFICATION_SOUND_VALUES" :key="sound" :value="sound">{{ t(`settings.general.sounds.${sound}`) }}</option></select><Button size="sm" variant="outline" @click="playNotificationSound(draft.notificationSound)">{{ t('settings.common.preview') }}</Button></div>
          </div>
          <label class="flex items-center gap-4 px-4 py-3">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.general.badge'">{{ t('settings.general.badge') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.badgeHint') }}</span></span>
            <Switch v-model="draft.notificationBadge" :aria-label="t('settings.general.badge')" />
          </label>
          <MutedNotifications />
        </div>
      </section>

      <section class="space-y-3" aria-labelledby="message-heading">
        <h2 id="message-heading" class="text-sm font-semibold" :data-setting-key="'settings.general.messageSending'">{{ t('settings.general.messageSending') }}</h2>
        <div class="divide-y rounded-lg border">
          <label class="flex items-center gap-4 px-4 py-3"><span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.general.autoOpenDiff'">{{ t('settings.general.autoOpenDiff') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.autoOpenDiffHint') }}</span></span><Switch v-model="draft.autoOpenDiff" :aria-label="t('settings.general.autoOpenDiff')" /></label>
          <fieldset class="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
            <legend class="sr-only">{{ t('settings.general.deliveryLegend') }}</legend>
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-medium" :data-setting-key="'settings.general.whileWorking'">{{ t('settings.general.whileWorking') }}</span>
              <span v-if="alternateDeliveryShortcut" class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.general.whileWorkingHint', { shortcut: alternateDeliveryShortcut }) }}</span>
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
    <RuntimeSettings v-slot="{ runtimeId }"><SessionDefaultsSection :runtime-id="runtimeId" /></RuntimeSettings>
  </SettingsPage>
</template>
