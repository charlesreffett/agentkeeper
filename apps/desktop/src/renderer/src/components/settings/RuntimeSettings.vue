<script setup lang="ts">
import { useSettingsRuntime } from '@/composables/useRuntimes'
import { useRuntimesStore } from '@/stores/runtimes'
import { t } from '@/i18n'

/** Settings a runtime keeps for itself, with the machine to change them on. */
const runtimes = useRuntimesStore()
const { runtimeId, offline } = useSettingsRuntime()
</script>

<template>
  <div class="space-y-6">
    <label v-if="runtimes.several" class="flex flex-col gap-2 rounded-lg border bg-muted/20 px-4 py-3 sm:flex-row sm:items-center">
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-medium">{{ t('settings.runtime.scope') }}</span>
        <span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.runtime.scopeHint') }}</span>
      </span>
      <select
        v-model="runtimeId"
        data-testid="settings-runtime"
        class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-60"
      >
        <option v-for="runtime in runtimes.listed" :key="runtime.id" :value="runtime.id">
          {{ runtimes.isOffline(runtime.id) ? t('shell.machine.offline', { machine: runtime.label }) : runtime.label }}
        </option>
      </select>
    </label>
    <p v-if="offline" class="text-sm text-muted-foreground" role="status">{{ t('settings.runtime.scopeOffline', { label: runtimes.labelOf(runtimeId) }) }}</p>
    <!-- Remounts per machine, so no draft made for one is saved to another. -->
    <div v-else :key="runtimeId" class="space-y-6"><slot :runtime-id="runtimeId" /></div>
  </div>
</template>
