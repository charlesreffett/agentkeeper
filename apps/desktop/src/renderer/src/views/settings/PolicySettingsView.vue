<script setup lang="ts">
import SettingsPage from '@/components/settings/SettingsPage.vue'
import RuntimeSettings from '@/components/settings/RuntimeSettings.vue'
import PolicySettings from '@/components/settings/PolicySettings.vue'
import { t } from '@/i18n'
</script>

<template>
  <SettingsPage :title="t('settings.sections.policy')" :description="t('settings.pages.policyDescription')">
    <RuntimeSettings v-slot="{ runtimeId }"><PolicySettings :runtime-id="runtimeId" /></RuntimeSettings>
  </SettingsPage>
</template>
