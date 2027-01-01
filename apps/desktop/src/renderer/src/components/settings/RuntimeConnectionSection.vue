<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { BALANCE_DRAFTS, balanceDrafts } from '@/lib/linkedProjects'
import { Bell, BellOff } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { ChevronRight, Pencil, Plus, RefreshCw, X } from '@/components/icons/app-icons'
import { useNotificationMutes } from '@/composables/useNotificationMutes'
import { useRuntimeConnections } from '@/composables/useRuntimes'
import { ipcErrorMessage } from '@/lib/ipcError'
import { runtimeFailureText } from '@/lib/runtimeFailure'
import { useRuntimesStore } from '@/stores/runtimes'
import type { RuntimeInfo, SshConnectionInput } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

const balance = ref(balanceDrafts())
watch(balance, enabled => localStorage.setItem(BALANCE_DRAFTS, String(enabled)))
/** The runtime whose own settings are unfolded. Viewing them changes nothing about where sessions run. */
const expanded = defineModel<RuntimeId | null>({ required: true })
defineSlots<{ details(props: { runtime: RuntimeInfo }): unknown }>()
const emit = defineEmits<{ environments: [manager: RuntimeId] }>()
const runtimes = useRuntimesStore()
const { mutes, setMuted } = useNotificationMutes()
const { save, remove, setEnabled, reconnect } = useRuntimeConnections()

interface Form { pairingLink: string; managedInstall: boolean; alternates?: string; id: RuntimeId | null; name: string; target: string; profile: string; remoteCommand: string; environment: boolean }
const form = ref<Form | null>(null)
const formError = ref<string | null>(null)
const FIELDS = ['name', 'target', 'profile', 'remoteCommand'] as const
// The rest of an environment's connection comes from the runtime that manages it.
const fields = computed(() => (form.value?.environment ? (['name'] as const) : FIELDS))
const saving = save.isPending
const canSave = computed(() => (!!form.value?.target.trim() || !!form.value?.pairingLink.trim()) && !saving.value)

function edit(runtime: RuntimeInfo | null) {
  const connection = runtime?.connection
  form.value = {
    pairingLink: '',
    managedInstall: !!connection?.managedInstall,
    alternates: connection?.instanceId && !connection.environment ? (connection.alternateTargets ?? []).join('\n') : undefined,
    id: runtime?.id ?? null,
    name: connection?.name ?? '',
    target: connection?.target ?? '',
    profile: connection?.profile ?? '',
    remoteCommand: connection?.remoteCommand ?? '',
    environment: !!connection?.environment,
  }
  formError.value = null
}

async function submit() {
  if (!form.value || !canSave.value) return
  const { id, target, ...optional } = form.value
  const input: SshConnectionInput = { target: target.trim() }
  if (optional.pairingLink.trim()) input.pairingLink = optional.pairingLink.trim()
  if (optional.managedInstall && !optional.remoteCommand.trim()) input.managedInstall = true
  const targets = optional.alternates?.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (targets?.length) input.alternateTargets = targets
  for (const key of ['name', 'profile', 'remoteCommand'] as const) if (optional[key].trim()) input[key] = optional[key].trim()
  formError.value = null
  try {
    await save.mutateAsync({ id, input })
    form.value = null
  } catch (error) {
    formError.value = ipcErrorMessage(error)
  }
}

async function run(action: Promise<unknown>) {
  try { await action } catch (error) { toast.error(ipcErrorMessage(error)) }
}

function removeRuntime(runtime: RuntimeInfo) {
  if (!window.confirm(t('settings.runtime.confirmRemove', { label: runtime.label }))) return
  if (form.value?.id === runtime.id) form.value = null
  void run(remove.mutateAsync(runtime.id))
}

function stateLabel(runtime: RuntimeInfo): string {
  switch (runtime.state) {
    case 'connected': return t('settings.runtime.stateConnected')
    case 'reconnecting': case 'restarting': return t('settings.runtime.stateReconnecting')
    case 'failed': return t('settings.runtime.stateFailed')
    case 'disabled': return runtime.connection?.paused === 'suspended' ? t('environments.state.suspended') : t('settings.runtime.stateDisabled')
    default: return t('settings.runtime.stateConnecting')
  }
}

const isExpanded = (runtime: RuntimeInfo) => expanded.value === runtime.id && runtimes.listed.includes(runtime)

const dotClass = (runtime: RuntimeInfo) =>
  ({ connected: 'bg-emerald-500', failed: 'bg-destructive', disabled: 'bg-muted-foreground/40' } as Record<string, string>)[runtime.state] ?? 'bg-amber-500'
</script>

<template>
  <section class="space-y-3" aria-labelledby="runtime-connection-heading" data-testid="runtime-connection">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0 flex-1 basis-72">
        <h2 id="runtime-connection-heading" class="text-sm font-semibold" :data-setting-key="'settings.runtime.title'">{{ t('settings.runtime.title') }}</h2>
        <p class="text-sm text-muted-foreground" :data-setting-key="'settings.runtime.target'">{{ t('settings.runtime.description') }}</p>
      </div>
      <Button v-if="!form" size="sm" variant="outline" class="shrink-0 gap-1.5" data-testid="runtime-add" @click="edit(null)"><Plus class="size-3.5" />{{ t('settings.runtime.add') }}</Button>
    </div>

    <label class="flex items-center gap-2 text-sm">
      <input v-model="balance" type="checkbox" />{{ t('settings.runtime.balance') }}
    </label>
    <ul class="divide-y rounded-lg border">
      <li v-for="runtime in runtimes.list" :key="runtime.id" data-testid="runtime-row" :data-runtime-id="runtime.id" :data-state="runtime.state">
        <div class="flex flex-wrap items-start gap-3 px-4 py-3">
        <span class="mt-1.5 size-2 shrink-0 rounded-full" :class="dotClass(runtime)" aria-hidden="true" />
        <div class="min-w-0 flex-1 basis-44">
          <button type="button" class="flex max-w-full items-center gap-1 text-sm font-medium enabled:hover:underline" data-testid="runtime-label"
            :disabled="!runtimes.listed.includes(runtime)" :aria-expanded="isExpanded(runtime)" :aria-controls="`runtime-details-${runtime.id}`"
            :title="`${t('settings.runtime.scope')} ${runtime.label}`" @click="expanded = isExpanded(runtime) ? null : runtime.id">
            <span class="truncate">{{ runtime.label }}</span>
            <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none" :class="isExpanded(runtime) && 'rotate-90'" aria-hidden="true" />
          </button>
          <button v-if="runtime.connection?.environment" type="button" class="text-xs text-muted-foreground hover:underline"
            :disabled="!runtimes.listed.some(r => r.id === runtime.connection?.environment?.managedBy)"
            @click="emit('environments', runtime.connection.environment.managedBy)">
            {{ t('settings.sections.environments') }} · {{ runtimes.describe(runtime.connection.environment.managedBy) }}
          </button>
          <p class="mt-0.5 text-xs text-muted-foreground" role="status">
            {{ stateLabel(runtime) }}<template v-if="runtime.runtime"> · {{ t('settings.runtime.details', { owner: runtime.runtime.owner, host: runtime.runtime.host, profile: runtime.runtime.profile, version: runtime.runtime.version }) }}</template>
            <template v-if="runtime.activeTarget && runtime.connection?.alternateTargets?.length"> · {{ runtime.activeTarget }}</template>
          </p>
          <p v-if="runtime.failure" class="mt-1 text-xs text-destructive" data-testid="runtime-connection-failure">{{ runtimeFailureText(runtime.failure) }}</p>
          <p v-if="runtime.error && runtime.state !== 'connected'" class="mt-1 break-words text-xs text-destructive" data-testid="runtime-connection-error">{{ runtime.error }}</p>
          <div v-if="runtime.outdated" class="mt-1 text-xs text-amber-700 dark:text-amber-400" data-testid="runtime-outdated">
            <p class="font-medium">{{ t('settings.runtime.outdatedTitle', { label: runtime.label }) }}</p>
            <p v-if="!runtime.connection">{{ t('settings.runtime.outdatedLocal', { version: runtime.runtime?.version ?? '?', app: runtime.outdated.appVersion }) }}</p>
            <p v-else>
              {{ t('settings.runtime.outdatedDetail', { version: runtime.runtime?.version ?? '?', app: runtime.outdated.appVersion }) }}
              <template v-if="runtime.outdated.missing">{{ t('settings.runtime.outdatedMissing', { count: runtime.outdated.missing.length }) }}</template>
            </p>
          </div>
        </div>
        <div class="ml-auto flex shrink-0 items-center gap-1">
          <Button size="icon" variant="ghost" class="size-7" data-testid="runtime-mute" :aria-pressed="mutes.runtimes.includes(runtime.id)" :title="t('settings.general.muteMachine', { label: runtime.label })" :aria-label="t('settings.general.muteMachine', { label: runtime.label })" @click="setMuted('runtimes', runtime.id, !mutes.runtimes.includes(runtime.id))"><component :is="mutes.runtimes.includes(runtime.id) ? BellOff : Bell" class="size-3.5" /></Button>
          <template v-if="runtime.connection">
          <Button v-if="runtime.state === 'failed' || runtime.state === 'reconnecting'" size="icon" variant="ghost" class="size-7" data-testid="runtime-retry" :title="t('settings.runtime.retry')" :aria-label="t('settings.runtime.retry')" @click="run(reconnect.mutateAsync(runtime.id))"><RefreshCw class="size-3.5" /></Button>
          <Button size="icon" variant="ghost" class="size-7" data-testid="runtime-edit" :title="t('settings.runtime.edit', { label: runtime.label })" :aria-label="t('settings.runtime.edit', { label: runtime.label })" @click="edit(runtime)"><Pencil class="size-3.5" /></Button>
          <Button size="icon" variant="ghost" class="size-7 hover:text-destructive" data-testid="runtime-remove" :title="t('settings.runtime.remove', { label: runtime.label })" :aria-label="t('settings.runtime.remove', { label: runtime.label })" @click="removeRuntime(runtime)"><X class="size-3.5" /></Button>
          <Switch class="ml-1" data-testid="runtime-enabled" :model-value="runtime.connection.enabled" :aria-label="t('settings.runtime.enabled', { label: runtime.label })" @update:model-value="(enabled: boolean) => run(setEnabled.mutateAsync({ id: runtime.id, enabled }))" />
          </template>
        </div>
        </div>
        <div v-if="isExpanded(runtime)" :id="`runtime-details-${runtime.id}`" class="space-y-4 border-t bg-muted/20 px-4 py-4" data-testid="runtime-details">
          <slot name="details" :runtime="runtime" />
        </div>
      </li>
    </ul>

    <form v-if="form" class="space-y-3 rounded-lg border p-4" data-testid="runtime-form" @submit.prevent="submit">
      <h3 class="text-sm font-medium">{{ form.id ? t('settings.runtime.editTitle') : t('settings.runtime.addTitle') }}</h3>
      <div class="grid gap-2 sm:grid-cols-[10rem_1fr] sm:items-center">
        <template v-for="field in fields" :key="field">
          <label :for="`runtime-${field}`" class="text-xs font-medium">{{ t(`settings.runtime.${field}`) }}</label>
          <input
            :id="`runtime-${field}`"
            v-model="form[field]"
            :data-testid="`runtime-${field}`"
            type="text"
            spellcheck="false"
            autocomplete="off"
            :required="field === 'target' && !form.pairingLink"
            :placeholder="t(`settings.runtime.${field}Placeholder`)"
            class="rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :class="field !== 'name' && 'font-mono'"
          />
        </template>
      </div>
      <label v-if="!form.environment && (!form.id || form.alternates !== undefined)" class="block space-y-1 text-xs">
        <span>{{ t('settings.runtime.pairLink') }}</span>
        <input v-model="form.pairingLink" type="password" autocomplete="new-password" placeholder="agentkeeper://pair…" class="block w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm" />
      </label>
      <label v-if="!form.environment && !form.remoteCommand && form.target && !form.target.startsWith('https://')" class="flex items-center gap-2 text-xs">
        <input v-model="form.managedInstall" type="checkbox" />{{ t('settings.runtime.install') }}
      </label>
      <label v-if="form.alternates !== undefined" class="block space-y-1 text-xs">
        <span class="font-medium">{{ t('settings.runtime.alternateTargets') }}</span>
        <textarea v-model="form.alternates" rows="2" spellcheck="false" autocomplete="off" data-testid="runtime-alternates"
          class="block w-full rounded-md border border-input bg-background px-3 py-1.5 font-mono text-sm" />
        <span class="block text-muted-foreground">{{ t('settings.runtime.alternateHint') }}</span>
      </label>
      <p v-if="formError" class="text-xs text-destructive" role="alert" data-testid="runtime-form-error">{{ formError }}</p>
      <div class="flex items-center gap-2">
        <Button type="submit" size="sm" :disabled="!canSave" data-testid="runtime-save">{{ form.id ? t('common.action.save') : t('settings.runtime.connect') }}</Button>
        <Button type="button" size="sm" variant="ghost" @click="form = null">{{ t('common.action.cancel') }}</Button>
        <span v-if="!form.environment" class="text-xs text-muted-foreground">{{ t('settings.runtime.addNote') }}</span>
      </div>
    </form>
  </section>
</template>
