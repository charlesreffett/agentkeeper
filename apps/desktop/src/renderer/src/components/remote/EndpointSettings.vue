<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useRegenerateCertificate, useRemoteEndpoint } from '@/composables/useRemoteAccess'
import { formatFingerprint } from '@/lib/remoteSetup'
import type { RemoteClient, RemoteEndpointSettings, RemoteTls } from '@shared/ipc-contract'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

const props = defineProps<{ runtimeId: RuntimeId; client: RemoteClient; enableLabel: string }>()
const fieldId = (field: string) => [props.client, field].join('-')

const { settings, status, interfaces, plainHttpAllowed, configure } = useRemoteEndpoint(props.runtimeId, props.client)
const regenerate = useRegenerateCertificate(props.runtimeId)
const draft = ref<RemoteEndpointSettings | null>(null)
const allowedHosts = ref('')
const trustedProxies = ref('')
const confirmingRegenerate = ref(false)

watch(settings, (next) => {
  if (!next) return
  draft.value = JSON.parse(JSON.stringify(next)) as RemoteEndpointSettings
  allowedHosts.value = next.allowedHosts.join(', ')
  trustedProxies.value = next.trustedProxies.join(', ')
}, { immediate: true })

const list = (text: string) => text.split(/[\s,]+/).filter(Boolean)

async function save(patch: Partial<RemoteEndpointSettings> = {}) {
  if (!draft.value) return
  draft.value = { ...draft.value, ...patch, allowedHosts: list(allowedHosts.value), trustedProxies: list(trustedProxies.value) }
  // Paths are entered one at a time; wait until both are there.
  const { tls } = draft.value
  if (tls.kind === 'user' && (!tls.certPath || !tls.keyPath)) return
  try {
    await configure.mutateAsync(draft.value)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  }
}

function setMode(mode: RemoteEndpointSettings['mode']) {
  // A proxy on this computer is the usual setup; the user can change it.
  if (mode === 'proxy' && !trustedProxies.value) trustedProxies.value = '127.0.0.1, ::1'
  // Only the phone endpoint may use plain HTTP on the network.
  const needsTls = mode === 'lan' && props.client === 'mcp' && draft.value?.tls.kind === 'none'
  void save({ mode, ...(needsTls ? { tls: { kind: 'self-signed' } } : {}) })
}

function setTls(kind: RemoteTls['kind']) {
  void save({ tls: kind === 'user' ? { kind, certPath: '', keyPath: '' } : { kind } })
}

async function choose(field: 'certPath' | 'keyPath') {
  const path = await window.agentkeeper.remote.choosePemFile()
  if (path && draft.value?.tls.kind === 'user') void save({ tls: { ...draft.value.tls, [field]: path } })
}

async function runRegenerate() {
  confirmingRegenerate.value = false
  try {
    await regenerate.mutateAsync()
    toast.success(t('settings.remote.certificateReplaced'))
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  }
}

const httpAllowed = computed(() => plainHttpAllowed.value && (props.client === 'mobile' || draft.value?.mode !== 'lan'))
const stateClass = computed(() => ({
  running: status.value?.insecure ? 'bg-warning' : 'bg-success',
  'needs-token': 'bg-warning',
  starting: 'bg-muted-foreground',
  error: 'bg-destructive',
  off: 'bg-muted-foreground',
})[status.value?.state ?? 'off'])
const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
</script>

<template>
  <div v-if="draft" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3">
        <Switch :id="fieldId('enabled')" :model-value="draft.enabled" @update:model-value="(v: boolean) => save({ enabled: v })" />
        <label :for="fieldId('enabled')" class="text-sm font-medium leading-none">{{ enableLabel }}</label>
      </div>
      <p class="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
        <span class="size-2 rounded-full" :class="stateClass" aria-hidden="true" />
        {{ t(`settings.remote.state.${status?.state ?? 'off'}`) }}
      </p>
    </div>

    <p v-if="status?.error" role="alert" class="text-xs text-destructive">{{ status.error }}</p>

    <div class="grid gap-4 sm:grid-cols-2">
      <div class="space-y-1">
        <label :for="fieldId('mode')" class="text-xs font-medium">{{ t('settings.remote.mode') }}</label>
        <select :id="fieldId('mode')" :class="selectClass" :value="draft.mode" @change="e => setMode((e.target as HTMLSelectElement).value as RemoteEndpointSettings['mode'])">
          <option value="loopback">{{ t('settings.remote.modes.loopback') }}</option>
          <option value="lan">{{ t('settings.remote.modes.lan') }}</option>
          <option value="proxy">{{ t('settings.remote.modes.proxy') }}</option>
        </select>
      </div>
      <div class="space-y-1">
        <label :for="fieldId('port')" class="text-xs font-medium">{{ t('settings.remote.port') }}</label>
        <Input :id="fieldId('port')" v-model.number="draft.port" type="number" min="1" max="65535" class="h-9" @change="save()" />
      </div>
      <div v-if="draft.mode === 'lan'" class="space-y-1">
        <label :for="fieldId('interface')" class="text-xs font-medium">{{ t('settings.remote.interface') }}</label>
        <select :id="fieldId('interface')" :class="selectClass" :value="draft.lanAddress" @change="e => save({ lanAddress: (e.target as HTMLSelectElement).value })">
          <option value="">{{ t('settings.remote.allInterfaces') }}</option>
          <option v-for="i in interfaces" :key="i.address" :value="i.address">{{ i.name }} ({{ i.address }})</option>
          <option v-if="draft.lanAddress && !interfaces.some(i => i.address === draft!.lanAddress)" :value="draft.lanAddress">{{ draft.lanAddress }}</option>
        </select>
      </div>
      <div class="space-y-1">
        <label :for="fieldId('tls')" class="text-xs font-medium">{{ t('settings.remote.encryption') }}</label>
        <select :id="fieldId('tls')" :class="selectClass" :value="draft.tls.kind" @change="e => setTls((e.target as HTMLSelectElement).value as RemoteTls['kind'])">
          <option value="none" :disabled="!httpAllowed">{{ t('settings.remote.tls.none') }}</option>
          <option value="self-signed">{{ t('settings.remote.tls.selfSigned') }}</option>
          <option value="user">{{ t('settings.remote.tls.user') }}</option>
        </select>
      </div>
      <template v-if="draft.tls.kind === 'user'">
        <div v-for="field in (['certPath', 'keyPath'] as const)" :key="field" class="space-y-1">
          <label :for="fieldId(field)" class="text-xs font-medium">{{ t(`settings.remote.${field}`) }}</label>
          <div class="flex gap-2">
            <Input :id="fieldId(field)" v-model="draft.tls[field]" spellcheck="false" class="h-9 font-mono text-xs" @change="save()" />
            <!-- The file picker shows this computer, and the runtime reads the file on its own. -->
            <Button v-if="runtimeId === LOCAL_RUNTIME_ID" size="sm" variant="outline" @click="choose(field)">{{ t('settings.remote.browse') }}</Button>
          </div>
        </div>
      </template>
      <div v-if="draft.mode !== 'loopback'" class="space-y-1">
        <label :for="fieldId('hosts')" class="text-xs font-medium">{{ t('settings.remote.allowedHosts') }}</label>
        <!-- i18n-ignore: example host name -->
        <Input :id="fieldId('hosts')" v-model="allowedHosts" spellcheck="false" placeholder="agents.example.com" class="h-9 font-mono text-xs" @change="save()" />
        <p class="text-xs text-muted-foreground">{{ t('settings.remote.allowedHostsHint') }}</p>
      </div>
      <div v-if="draft.mode === 'proxy'" class="space-y-1">
        <label :for="fieldId('proxies')" class="text-xs font-medium">{{ t('settings.remote.trustedProxies') }}</label>
        <Input :id="fieldId('proxies')" v-model="trustedProxies" spellcheck="false" placeholder="127.0.0.1" class="h-9 font-mono text-xs" @change="save()" />
        <p class="text-xs text-muted-foreground">{{ t('settings.remote.trustedProxiesHint') }}</p>
      </div>
    </div>

    <p v-if="draft.mode === 'lan' && draft.tls.kind === 'none'" class="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
      {{ t('settings.remote.insecureWarning') }}
    </p>

    <dl v-if="status?.state === 'running'" class="space-y-2 text-xs">
      <div>
        <dt class="font-medium">{{ t('settings.remote.address') }}</dt>
        <dd v-for="url in status.urls" :key="url" class="break-all font-mono text-muted-foreground select-text">{{ url }}</dd>
      </div>
      <div v-if="status.fingerprint">
        <dt class="font-medium">{{ t('settings.remote.fingerprint') }}</dt>
        <dd class="break-all font-mono text-muted-foreground select-text">{{ formatFingerprint(status.fingerprint) }}</dd>
      </div>
    </dl>

    <div v-if="draft.tls.kind === 'self-signed' && status?.fingerprint" class="flex flex-wrap items-center gap-2">
      <template v-if="confirmingRegenerate">
        <p class="text-xs">{{ t('settings.remote.replaceCertificateConfirm') }}</p>
        <Button size="sm" variant="destructive" @click="runRegenerate">{{ t('settings.remote.replaceCertificate') }}</Button>
        <Button size="sm" variant="ghost" @click="confirmingRegenerate = false">{{ t('common.action.cancel') }}</Button>
      </template>
      <Button v-else size="sm" variant="outline" :disabled="regenerate.isPending.value" @click="confirmingRegenerate = true">{{ t('settings.remote.replaceCertificate') }}</Button>
    </div>
  </div>
</template>
