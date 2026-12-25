<script setup lang="ts">
import SettingsPage from '@/components/settings/SettingsPage.vue'
import RuntimeSettings from '@/components/settings/RuntimeSettings.vue'
import WorktreesSettings from '@/components/settings/WorktreesSettings.vue'
import { t } from '@/i18n'
</script>

<template>
  <SettingsPage :title="t('projectActions.cleanup.settingsTitle')" :description="t('projectActions.cleanup.settingsDescription')">
    <RuntimeSettings v-slot="{ runtimeId }"><WorktreesSettings :runtime-id="runtimeId" /></RuntimeSettings>
  </SettingsPage>
</template>
