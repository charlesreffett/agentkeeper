<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useRelay, useRemoteDevices } from '@/composables/useRemoteAccess'
import { ipcErrorMessage } from '@/lib/ipcError'
import { parseRelayLink } from '@shared/relay-link'
import type { RemoteRelayStatus } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

const props = defineProps<{ runtimeId: RuntimeId; relay: RemoteRelayStatus | null }>()
const configure = useRelay(props.runtimeId)
const { devices } = useRemoteDevices(props.runtimeId)
const link = ref('')
const error = ref('')
const removing = ref(false)

const parsed = computed(() => parseRelayLink(link.value))
const problem = computed(() => error.value || (link.value.trim() && !parsed.value ? t('errors.remote.relayLink') : ''))
const dot = computed(() => ({ waiting: 'bg-muted-foreground', connecting: 'bg-muted-foreground', connected: 'bg-success', error: 'bg-destructive' })[props.relay?.state ?? 'waiting'])

async function set(value: string | null) {
  error.value = ''
  try {
    await configure.mutateAsync(value)
    link.value = ''
    removing.value = false
    configure.reset()
  } catch (reason) {
    error.value = ipcErrorMessage(reason)
  }
}
</script>

<template>
  <div v-if="relay" class="space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <p class="min-w-0 break-all font-mono text-xs">{{ relay.domain }}</p>
      <p class="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite" data-testid="relay-state" :data-state="relay.state">
        <span class="size-2 rounded-full" :class="dot" aria-hidden="true" />
        {{ t(`settings.remote.relayStates.${relay.state}`) }}
      </p>
    </div>
    <p v-if="relay.error" role="alert" class="text-xs text-destructive">{{ relay.error }}</p>
    <p v-if="devices?.length" class="text-xs text-muted-foreground">{{ t('settings.remote.relayPairAgain') }}</p>
    <div class="flex flex-wrap items-center gap-2">
      <template v-if="removing">
        <p class="text-xs">{{ t('settings.remote.relayRemoveHint') }}</p>
        <Button size="sm" variant="destructive" data-testid="relay-remove-confirm" :disabled="configure.isPending.value" @click="set(null)">{{ t('settings.remote.relayRemove') }}</Button>
        <Button size="sm" variant="ghost" @click="removing = false">{{ t('common.action.cancel') }}</Button>
      </template>
      <Button v-else size="sm" variant="outline" data-testid="relay-remove" @click="removing = true">{{ t('settings.remote.relayRemove') }}</Button>
    </div>
  </div>

  <form v-else class="space-y-2" @submit.prevent="parsed && set(link)">
    <label for="relay-link" class="block text-xs font-medium">{{ t('settings.remote.relayLinkLabel') }}</label>
    <div class="flex gap-2">
      <!-- i18n-ignore: example link -->
      <Input id="relay-link" v-model="link" class="h-9 font-mono text-xs" placeholder="agentkeeper://relay?…" spellcheck="false" autocapitalize="off" autocomplete="off" aria-describedby="relay-hint" data-testid="relay-link" @input="error = ''" />
      <Button size="sm" class="h-9" variant="outline" type="submit" data-testid="relay-use" :disabled="!parsed || configure.isPending.value">{{ t('settings.remote.relayUse') }}</Button>
    </div>
    <p v-if="problem" role="alert" class="text-xs text-destructive">{{ problem }}</p>
    <p id="relay-hint" class="text-xs text-muted-foreground">{{ t('settings.remote.relayHint') }}</p>
  </form>
</template>
