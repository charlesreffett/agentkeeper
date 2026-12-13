<script setup lang="ts">
import SettingsPage from '@/components/settings/SettingsPage.vue'
import MobileSettingsPanel from '@/components/MobileSettingsPanel.vue'
import { t } from '@/i18n'
</script>

<template>
  <SettingsPage :title="t('settings.sections.remote')" :description="t('settings.pages.remoteDescription')">
    <MobileSettingsPanel />
  </SettingsPage>
</template>
