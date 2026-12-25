<script setup lang="ts">
import EnvironmentsSettings from '@/components/settings/EnvironmentsSettings.vue'
import RuntimeSettings from '@/components/settings/RuntimeSettings.vue'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import { t } from '@/i18n'
</script>

<template>
  <SettingsPage :title="t('environments.title')" :description="t('environments.description')">
    <RuntimeSettings v-slot="{ runtimeId }"><EnvironmentsSettings :runtime-id="runtimeId" /></RuntimeSettings>
  </SettingsPage>
</template>
