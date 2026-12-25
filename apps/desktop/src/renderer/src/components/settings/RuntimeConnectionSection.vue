<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { useRuntimeConnection } from '@/composables/useRuntimeConnection'
import { runtimeFailureText } from '@/lib/runtimeFailure'
import { t } from '@/i18n'

const { info, retry, retrying, setConnection, switching, error } = useRuntimeConnection()

const mode = ref<'local' | 'ssh'>('local')
const target = ref('')
const profile = ref('')
const remoteCommand = ref('')

watch(info, (value) => {
  if (!value) return
  const connection = value.connection
  mode.value = connection.kind
  if (connection.kind === 'ssh') {
    target.value = connection.target
    profile.value = connection.profile ?? ''
    remoteCommand.value = connection.remoteCommand ?? ''
  }
}, { immediate: true })

const stateLabel = computed(() => {
  switch (info.value?.state) {
    case 'connected': case 'resynced': return t('settings.runtime.stateConnected')
    case 'reconnecting': case 'restarting': return t('settings.runtime.stateReconnecting')
    case 'failed': return t('settings.runtime.stateFailed')
    default: return t('settings.runtime.stateConnecting')
  }
})

const connected = computed(() => info.value?.state === 'connected' || info.value?.state === 'resynced')
const errorText = computed(() => (error.value instanceof Error ? error.value.message : null) ?? info.value?.error ?? null)

async function connect(): Promise<void> {
  if (mode.value === 'local') {
    await setConnection({ kind: 'local' }).catch(() => {})
    return
  }
  await setConnection({
    kind: 'ssh',
    target: target.value.trim(),
    ...(profile.value.trim() ? { profile: profile.value.trim() } : {}),
    ...(remoteCommand.value.trim() ? { remoteCommand: remoteCommand.value.trim() } : {}),
  }).catch(() => {})
}
</script>

<template>
  <section class="space-y-3" aria-labelledby="runtime-connection-heading" data-testid="runtime-connection">
    <h2 id="runtime-connection-heading" class="text-sm font-semibold" :data-setting-key="'settings.runtime.title'">{{ t('settings.runtime.title') }}</h2>
    <p class="text-xs text-muted-foreground">{{ t('settings.runtime.description') }}</p>
    <div class="divide-y rounded-lg border">
      <div v-if="info" class="flex items-start gap-3 px-4 py-3">
        <span class="mt-1.5 size-2 shrink-0 rounded-full" :class="connected ? 'bg-emerald-500' : info.state === 'failed' ? 'bg-destructive' : 'bg-amber-500'" aria-hidden="true" />
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium" data-testid="runtime-connection-label">{{ info.state === 'connected' || info.state === 'resynced' ? t('settings.runtime.current', { label: info.label }) : info.label }}</span>
          <span class="mt-0.5 block text-xs text-muted-foreground">
            {{ stateLabel }}<template v-if="info.runtime"> · {{ t('settings.runtime.details', { owner: info.runtime.owner, host: info.runtime.host, profile: info.runtime.profile, version: info.runtime.version }) }}</template>
          </span>
          <span v-if="info.failure" class="mt-1 block text-xs text-destructive" data-testid="runtime-connection-failure">{{ runtimeFailureText(info.failure) }}</span>
          <span v-if="errorText && !connected" class="mt-1 block break-words text-xs text-destructive" data-testid="runtime-connection-error">{{ errorText }}</span>
          <span v-if="info.outdated" class="mt-1 block text-xs text-amber-700 dark:text-amber-400" data-testid="runtime-outdated">
            <span class="block font-medium">{{ t('settings.runtime.outdatedTitle') }}</span>
            {{ t('settings.runtime.outdatedDetail', { version: info.runtime?.version ?? '?', app: info.outdated.appVersion }) }}
            <template v-if="info.outdated.missing">{{ t('settings.runtime.outdatedMissing', { count: info.outdated.missing.length }) }}</template>
          </span>
        </span>
        <Button v-if="info.state === 'failed' || info.state === 'reconnecting'" size="sm" variant="outline" :disabled="retrying" data-testid="runtime-retry" @click="retry()">
          {{ t('settings.runtime.retry') }}
        </Button>
      </div>
      <fieldset class="space-y-3 px-4 py-3">
        <legend class="sr-only">{{ t('settings.runtime.title') }}</legend>
        <label class="flex items-center gap-2 text-sm">
          <input v-model="mode" type="radio" value="local" name="runtime-mode" data-testid="runtime-mode-local" />
          {{ t('settings.runtime.local') }}
        </label>
        <label class="flex items-center gap-2 text-sm">
          <input v-model="mode" type="radio" value="ssh" name="runtime-mode" data-testid="runtime-mode-ssh" />
          {{ t('settings.runtime.ssh') }}
        </label>
        <div v-if="mode === 'ssh'" class="grid gap-2 sm:grid-cols-[10rem_1fr] sm:items-center">
          <label for="runtime-target" class="text-xs font-medium">{{ t('settings.runtime.target') }}</label>
          <input id="runtime-target" v-model="target" data-testid="runtime-target" type="text" spellcheck="false" autocomplete="off" :placeholder="t('settings.runtime.targetPlaceholder')" class="rounded-md border border-input bg-background px-3 py-1.5 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <label for="runtime-profile" class="text-xs font-medium">{{ t('settings.runtime.profile') }}</label>
          <input id="runtime-profile" v-model="profile" data-testid="runtime-profile" type="text" spellcheck="false" autocomplete="off" :placeholder="t('settings.runtime.profilePlaceholder')" class="rounded-md border border-input bg-background px-3 py-1.5 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <label for="runtime-command" class="text-xs font-medium">{{ t('settings.runtime.remoteCommand') }}</label>
          <input id="runtime-command" v-model="remoteCommand" data-testid="runtime-command" type="text" spellcheck="false" autocomplete="off" :placeholder="t('settings.runtime.remoteCommandPlaceholder')" class="rounded-md border border-input bg-background px-3 py-1.5 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </div>
        <div class="flex items-center gap-3">
          <Button size="sm" :disabled="switching || (mode === 'ssh' && !target.trim())" data-testid="runtime-connect" @click="connect">
            {{ mode === 'ssh' ? t('settings.runtime.connect') : t('settings.runtime.useLocal') }}
          </Button>
          <span class="text-xs text-muted-foreground">{{ t('settings.runtime.switchNote') }}</span>
        </div>
      </fieldset>
    </div>
  </section>
</template>
