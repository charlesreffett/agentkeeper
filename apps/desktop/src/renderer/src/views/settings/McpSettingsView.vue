<script setup lang="ts">
import SettingsPage from '@/components/settings/SettingsPage.vue'
import McpSettingsPanel from './McpSettingsPanel.vue'
import { t } from '@/i18n'
</script>
<template><SettingsPage :title="t('settings.sections.mcp')" :description="t('settings.pages.mcpDescription')"><McpSettingsPanel /></SettingsPage></template>
