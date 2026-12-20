<script setup lang="ts">
import { computed } from 'vue'
import { toast } from 'vue-sonner'
import type { HarnessVersionState } from '@shared/ipc-contract'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Copy } from '@/components/icons/app-icons'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import { useAppUpdates, useHarnessUpdates } from '@/composables/useUpdates'
import { useSettingsQuery } from '@/composables/useSettingsQuery'
import { formatters, t } from '@/i18n'

const { state: update, check: checkApp, download, install } = useAppUpdates()
const { snapshot, harnesses, updatable, busy, check, update: updateHarnesses } = useHarnessUpdates()
const { saveSettings } = useSettingsQuery()

const lastChecked = computed(() => {
  const times = harnesses.value.map((h) => h.checkedAt).filter((t): t is number => t !== null)
  return times.length ? formatters.value.time(Math.max(...times), { hour: 'numeric', minute: '2-digit' }) : null
})
const checking = computed(() => check.isPending.value || harnesses.value.some((h) => h.activity === 'checking'))

function statusText(h: HarnessVersionState): string {
  if (h.status === 'missing') return t('settings.updates.notInstalled')
  if (h.status === 'outdated') return t('settings.updates.versionAvailable', { version: h.latestVersion ?? '' })
  if (h.status === 'current') return t('settings.updates.upToDate')
  if (h.checkError) return t('settings.updates.checkFailed', { error: h.checkError })
  if (h.canUpdate && h.source === 'self' && h.checkedAt) return t('settings.updates.noFeed')
  return snapshot.value?.autoCheck ? t('settings.updates.notChecked') : t('settings.updates.autoOff')
}

function dotClass(h: HarnessVersionState): string {
  if (h.status === 'outdated') return 'bg-primary'
  if (h.status === 'current') return 'bg-success'
  return 'bg-muted-foreground/40'
}

async function copy(command: string) {
  await navigator.clipboard.writeText(command)
  toast.success(t('settings.updates.commandCopied'))
}

function setAutoCheck(value: boolean) {
  void saveSettings({ harnessUpdateChecks: value })
}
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

    <section v-if="snapshot" class="space-y-3" aria-labelledby="harness-updates-heading">
      <div class="flex items-end justify-between gap-4">
        <div>
          <h2 id="harness-updates-heading" class="text-sm font-semibold" :data-setting-key="'settings.updates.harnesses'">{{ t('settings.updates.harnesses') }}</h2>
          <p class="mt-1 text-xs text-muted-foreground">
            {{ t('settings.updates.harnessesHint') }}
          </p>
        </div>
        <div class="flex shrink-0 gap-2">
          <Button v-if="updatable.length > 1" size="sm" :disabled="busy.length > 0" @click="updateHarnesses(updatable.map((h) => h.harnessId))">{{ t('settings.updates.updateAll') }}</Button>
          <Button size="sm" variant="outline" :disabled="checking" @click="check.mutate()">{{ checking ? t('settings.updates.checkingShort') : t('settings.updates.checkNow') }}</Button>
        </div>
      </div>

      <div class="divide-y rounded-lg border">
        <label class="flex items-center gap-4 px-4 py-3">
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-medium" :data-setting-key="'settings.updates.autoCheck'">{{ t('settings.updates.autoCheck') }}</span>
            <span class="mt-0.5 block text-xs text-muted-foreground">
              {{ t('settings.updates.autoCheckHint') }}
              <template v-if="lastChecked"> {{ t('settings.updates.lastChecked', { time: lastChecked }) }}</template>
            </span>
          </span>
          <Switch :model-value="snapshot.autoCheck" :aria-label="t('settings.updates.autoCheck')" @update:model-value="setAutoCheck" />
        </label>

        <div v-for="h in harnesses" :key="h.harnessId" class="space-y-2 px-4 py-3">
          <div class="flex items-center gap-3">
            <span class="size-2 shrink-0 rounded-full" :class="dotClass(h)" aria-hidden="true" />
            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium">
                {{ h.harnessName }}
                <span v-if="h.currentVersion" class="ml-1 font-normal tabular-nums text-muted-foreground">{{ h.currentVersion }}</span>
              </p>
              <p class="mt-0.5 text-xs text-muted-foreground" :class="h.status === 'outdated' && 'text-foreground'" role="status">
                <template v-if="h.status !== 'missing'">{{ t(`settings.updates.source.${h.source}`) }} · </template>{{ statusText(h) }}
              </p>
            </div>
            <Button
              v-if="h.canUpdate && (h.status === 'outdated' || (h.status === 'unknown' && h.source === 'self'))"
              size="sm"
              :variant="h.status === 'outdated' ? 'default' : 'outline'"
              :disabled="h.activity !== 'idle'"
              @click="updateHarnesses([h.harnessId])"
            >
              {{ h.activity === 'updating' ? t('settings.updates.updating') : h.status === 'outdated' ? t('settings.updates.update') : t('settings.updates.runUpdater') }}
            </Button>
          </div>

          <div v-if="h.status !== 'missing' && h.updateCommand && !h.canUpdate" class="flex items-center gap-2 pl-5">
            <code class="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">{{ h.updateCommand }}</code>
            <Button size="icon" variant="ghost" class="size-7" :aria-label="t('settings.updates.copyCommand', { harness: h.harnessName })" @click="copy(h.updateCommand)"><Copy class="size-3.5" /></Button>
          </div>
          <p v-else-if="h.status !== 'missing' && !h.updateCommand && h.binaryPath" class="pl-5 text-xs text-muted-foreground">
            <i18n-t keypath="settings.updates.unrecognized" scope="global">
              <template #path><span class="font-mono">{{ h.binaryPath }}</span></template>
            </i18n-t>
          </p>

          <details v-if="h.lastResult?.outcome === 'failed'" class="pl-5 text-xs">
            <summary class="cursor-pointer text-destructive">{{ t('settings.updates.lastFailed', { message: h.lastResult.message }) }}</summary>
            <pre v-if="h.lastResult.output" class="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 font-mono">{{ h.lastResult.output }}</pre>
          </details>
        </div>
      </div>
    </section>
    <p v-else-if="!update" class="text-sm text-muted-foreground">{{ t('settings.updates.loading') }}</p>
  </SettingsPage>
</template>
