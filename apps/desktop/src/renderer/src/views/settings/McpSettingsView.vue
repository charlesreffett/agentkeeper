<script setup lang="ts">
import SettingsPage from '@/components/settings/SettingsPage.vue'
import RuntimeSettings from '@/components/settings/RuntimeSettings.vue'
import McpSettingsPanel from './McpSettingsPanel.vue'
import { t } from '@/i18n'
</script>

<template>
  <SettingsPage :title="t('settings.sections.mcp')" :description="t('settings.pages.mcpDescription')">
    <RuntimeSettings v-slot="{ runtimeId }"><McpSettingsPanel :runtime-id="runtimeId" /></RuntimeSettings>
  </SettingsPage>
</template>
