<script setup lang="ts">
import SettingsPage from '@/components/settings/SettingsPage.vue'
import RuntimeSettings from '@/components/settings/RuntimeSettings.vue'
import ModelsSettings from '@/components/settings/ModelsSettings.vue'
import { t } from '@/i18n'
</script>

<template>
  <SettingsPage :title="t('settings.sections.models')" :description="t('settings.models.description')">
    <RuntimeSettings v-slot="{ runtimeId }"><ModelsSettings :runtime-id="runtimeId" /></RuntimeSettings>
  </SettingsPage>
</template>
