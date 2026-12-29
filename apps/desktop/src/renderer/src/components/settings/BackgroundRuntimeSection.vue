<script setup lang="ts">
import { computed } from 'vue'
import { useMutation } from '@tanstack/vue-query'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useSettingsQuery } from '@/composables/useSettingsQuery'
import { ipcErrorMessage } from '@/lib/ipcError'
import { useRuntimesStore } from '@/stores/runtimes'
import { LOCAL_RUNTIME_ID } from '@shared/runtime-identity'
import { formatters, t } from '@/i18n'

const runtimes = useRuntimesStore()
const { settings, saveSettings } = useSettingsQuery()
const quitAndStop = useMutation({ mutationFn: () => window.agentkeeper.runtime.quitAndStop() })

const local = computed(() => runtimes.list.find(({ id }) => id === LOCAL_RUNTIME_ID))
const state = computed(() => {
  const { background, runtime, state: connection } = local.value ?? {}
  if (!background || !runtime || connection !== 'connected') return t('settings.background.stateUnknown')
  const values = { pid: runtime.pid, since: formatters.value.dateTime(background.startedAt) }
  if (!background.managed) return t('settings.background.stateUnmanaged', values)
  return background.keepRunning ? t('settings.background.stateKeeps', values) : t('settings.background.stateStops', values)
})

async function save(patch: Parameters<typeof saveSettings>[0]) {
  try { await saveSettings(patch) } catch (error) { toast.error(ipcErrorMessage(error)) }
}
</script>

<template>
  <section v-if="settings" class="space-y-3" aria-labelledby="background-heading" data-testid="background-runtime">
    <h2 id="background-heading" class="text-sm font-semibold" :data-setting-key="'settings.background.title'">{{ t('settings.background.title') }}</h2>
    <div class="divide-y rounded-lg border">
      <label class="flex items-center gap-4 px-4 py-3">
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium" :data-setting-key="'settings.background.keepRunning'">{{ t('settings.background.keepRunning') }}</span>
          <span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.background.keepRunningHint') }}</span>
        </span>
        <Switch data-testid="keep-running" :model-value="settings.keepRuntimeRunning" :aria-label="t('settings.background.keepRunning')" @update:model-value="(keepRuntimeRunning: boolean) => save({ keepRuntimeRunning })" />
      </label>
      <div class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
        <p class="min-w-0 flex-1 text-xs text-muted-foreground" role="status" data-testid="background-state">{{ state }}</p>
        <Button v-if="local?.background?.managed && local.background.keepRunning" size="sm" variant="outline" class="shrink-0" data-testid="quit-and-stop" @click="quitAndStop.mutate()">{{ t('settings.background.quitAndStop') }}</Button>
      </div>
      <label class="flex items-center gap-4 px-4 py-3">
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium" :data-setting-key="'settings.background.keepAwake'">{{ t('settings.background.keepAwake') }}</span>
          <span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.background.keepAwakeHint') }}</span>
          <span v-if="settings.keepComputerAwake && local?.background?.keepAwake === 'unavailable'" class="mt-1 block text-xs text-destructive" role="status" data-testid="keep-awake-unavailable">{{ t('settings.background.keepAwakeUnavailable') }}</span>
        </span>
        <Switch data-testid="keep-awake" :model-value="settings.keepComputerAwake" :aria-label="t('settings.background.keepAwake')" @update:model-value="(keepComputerAwake: boolean) => save({ keepComputerAwake })" />
      </label>
    </div>
  </section>
</template>
