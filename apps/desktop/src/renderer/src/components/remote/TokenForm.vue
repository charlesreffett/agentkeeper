<script setup lang="ts">
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import CopyBlock from '@/components/remote/CopyBlock.vue'
import QrCode from '@/components/remote/QrCode.vue'
import { useRemoteEndpoint, useRemoteTokens } from '@/composables/useRemoteAccess'
import { claudeSetupCommand, codexSetupCommand, pairingLink } from '@/lib/remoteSetup'
import type { IssuedRemoteToken, RemoteClient, RemoteScope } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

const props = defineProps<{ runtimeId: RuntimeId; client: RemoteClient; submitLabel: string; defaultName: string }>()
const fieldId = (field: string) => [props.client, field].join('-')

const DAY_MS = 86_400_000
const { status, certificatePath } = useRemoteEndpoint(props.runtimeId, props.client)
const { issue } = useRemoteTokens(props.runtimeId)
const availableScopes = computed<RemoteScope[]>(() => (props.client === 'mcp' ? ['read', 'control', 'debug'] : ['read', 'control']))
const name = ref(props.defaultName)
const scopes = ref<RemoteScope[]>(props.client === 'mcp' ? ['read'] : ['read', 'control'])
const expiryDays = ref(props.client === 'mcp' ? 90 : 0)
const issued = ref<IssuedRemoteToken | null>(null)
const urlIndex = ref(0)

const url = computed(() => status.value?.urls[urlIndex.value] ?? status.value?.urls[0] ?? null)
const setup = computed(() => (issued.value && url.value
  ? { url: url.value, token: issued.value.secret, certificatePath: status.value?.selfSigned ? certificatePath.value : null }
  : null))
const link = computed(() => (issued.value && url.value
  ? pairingLink({ url: url.value, token: issued.value.secret, fingerprint: status.value?.selfSigned ? status.value.fingerprint : null })
  : null))

async function submit() {
  try {
    issued.value = await issue.mutateAsync({
      name: name.value,
      client: props.client,
      scopes: scopes.value,
      expiresAt: expiryDays.value ? Date.now() + expiryDays.value * DAY_MS : null,
    })
    issue.reset()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  }
}
</script>

<template>
  <div v-if="issued" class="space-y-4 rounded-md border border-border p-4">
    <p class="text-sm font-medium">{{ t('settings.remote.secretOnce') }}</p>
    <p v-if="!url" class="text-xs text-muted-foreground">{{ t('settings.remote.enableFirst') }}</p>
    <label v-if="(status?.urls.length ?? 0) > 1" class="block space-y-1 text-xs font-medium">
      {{ t('settings.remote.address') }}
      <select v-model.number="urlIndex" class="block h-9 w-full rounded-md border border-input bg-background px-2 font-mono text-xs font-normal">
        <option v-for="(u, i) in status!.urls" :key="u" :value="i">{{ u }}</option>
      </select>
    </label>
    <div v-if="client === 'mobile' && link" class="flex flex-wrap items-start gap-4">
      <QrCode :value="link" :label="t('settings.remote.qrLabel')" />
      <p class="max-w-64 text-xs text-muted-foreground">{{ t('settings.remote.qrHint') }}</p>
    </div>
    <CopyBlock :label="t('settings.remote.token')" :value="issued.secret" />
    <template v-if="client === 'mcp' && setup">
      <CopyBlock label="Claude Code" :value="claudeSetupCommand(setup)" />
      <CopyBlock label="Codex" :value="codexSetupCommand(setup)" />
      <p v-if="setup.certificatePath" class="text-xs text-muted-foreground">{{ t('settings.remote.certificateEnvHint') }}</p>
    </template>
    <Button size="sm" @click="issued = null">{{ t('common.action.close') }}</Button>
  </div>

  <form v-else class="space-y-3 rounded-md border border-border p-4" @submit.prevent="submit">
    <div class="grid gap-3 sm:grid-cols-2">
      <div class="space-y-1">
        <label :for="fieldId('token-name')" class="text-xs font-medium">{{ t('settings.remote.tokenName') }}</label>
        <Input :id="fieldId('token-name')" v-model="name" maxlength="80" class="h-9" />
      </div>
      <div class="space-y-1">
        <label :for="fieldId('token-expiry')" class="text-xs font-medium">{{ t('settings.remote.expires') }}</label>
        <select :id="fieldId('token-expiry')" v-model.number="expiryDays" class="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
          <option v-for="days in [7, 30, 90, 365]" :key="days" :value="days">{{ t('settings.remote.expiresInDays', { count: days }, days) }}</option>
          <option :value="0">{{ t('settings.remote.never') }}</option>
        </select>
      </div>
    </div>
    <fieldset class="space-y-2">
      <legend class="text-xs font-medium">{{ t('settings.remote.permissions') }}</legend>
      <label v-for="scope in availableScopes" :key="scope" class="flex items-start gap-2 text-xs">
        <input v-model="scopes" type="checkbox" :value="scope" class="mt-0.5 accent-primary" />
        <span><span class="font-medium">{{ t(`settings.remote.scopes.${scope}`) }}</span>
          <span class="block text-muted-foreground">{{ t(`settings.remote.scopeHints.${scope}`) }}</span></span>
      </label>
    </fieldset>
    <Button size="sm" type="submit" :disabled="issue.isPending.value || !name.trim() || !scopes.length">{{ submitLabel }}</Button>
  </form>
</template>
