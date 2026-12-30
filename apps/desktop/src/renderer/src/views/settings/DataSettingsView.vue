<script setup lang="ts">
import SettingsPage from '@/components/settings/SettingsPage.vue'
import RuntimeSettings from '@/components/settings/RuntimeSettings.vue'
import UsageRetentionSection from '@/components/settings/UsageRetentionSection.vue'
import StorageSection from '@/components/settings/StorageSection.vue'
import ResetSection from '@/components/settings/ResetSection.vue'
import { t } from '@/i18n'
</script>

<template>
  <SettingsPage :title="t('settings.sections.data')" :description="t('settings.data.description')">
    <RuntimeSettings v-slot="{ runtimeId }">
      <UsageRetentionSection :runtime-id="runtimeId" />
      <StorageSection :key="runtimeId" :runtime-id="runtimeId" />
      <ResetSection :runtime-id="runtimeId" />
    </RuntimeSettings>
  </SettingsPage>
</template>
