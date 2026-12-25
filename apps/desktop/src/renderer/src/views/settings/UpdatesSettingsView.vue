<script setup lang="ts">
import { Button } from '@/components/ui/button'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import RuntimeSettings from '@/components/settings/RuntimeSettings.vue'
import HarnessUpdatesSection from '@/components/settings/HarnessUpdatesSection.vue'
import { useAppUpdates } from '@/composables/useUpdates'
import { formatters, t } from '@/i18n'

const { state: update, check: checkApp, download, install } = useAppUpdates()
</script>

<template>
  <SettingsPage :title="t('settings.sections.updates')" :description="t('settings.updates.description')">
    <section v-if="update" class="space-y-3" aria-labelledby="updates-heading">
      <h2 id="updates-heading" class="text-sm font-semibold">AgentKeeper</h2>
      <div class="flex flex-col gap-4 rounded-lg border p-4 sm:flex-row sm:items-center">
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium">{{ t('settings.updates.version', { version: update.currentVersion }) }}</p>
          <p class="mt-1 text-xs text-muted-foreground" role="status" aria-live="polite">
            <template v-if="update.status === 'unsupported'">{{ update.message }}</template>
            <template v-else-if="update.status === 'checking'">{{ t('settings.updates.checking') }}</template>
            <template v-else-if="update.status === 'available'">{{ t('settings.updates.available', { version: update.availableVersion ?? '' }) }}</template>
            <template v-else-if="update.status === 'downloading'">{{ t('settings.updates.downloading', { version: update.availableVersion ?? '', percent: formatters.percent((update.progressPercent ?? 0) / 100) }) }}</template>
            <template v-else-if="update.status === 'downloaded'">{{ t('settings.updates.downloaded', { version: update.availableVersion ?? '' }) }}</template>
            <template v-else-if="update.status === 'up-to-date'">{{ t('settings.updates.appUpToDate') }}</template>
            <template v-else-if="update.status === 'error'">{{ update.message ?? t('settings.updates.failed') }}</template>
            <template v-else>{{ t('settings.updates.checkedAtStartup') }}</template>
          </p>
        </div>
        <Button v-if="update.status === 'available'" size="sm" @click="download">{{ t('settings.updates.download') }}</Button>
        <Button v-else-if="update.status === 'downloaded'" size="sm" @click="install">{{ t('settings.updates.restartInstall') }}</Button>
        <Button v-else size="sm" variant="outline" :disabled="update.status === 'checking' || update.status === 'downloading' || update.status === 'unsupported'" @click="checkApp">{{ t('settings.updates.check') }}</Button>
      </div>
    </section>

    <RuntimeSettings v-slot="{ runtimeId }"><HarnessUpdatesSection :runtime-id="runtimeId" /></RuntimeSettings>
    <p v-if="!update" class="text-sm text-muted-foreground">{{ t('settings.updates.loading') }}</p>
  </SettingsPage>
</template>
