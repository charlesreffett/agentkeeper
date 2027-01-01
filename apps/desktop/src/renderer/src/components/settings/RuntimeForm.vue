<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Link, SquareTerminal } from '@/components/icons/app-icons'
import { useRuntimeConnections } from '@/composables/useRuntimes'
import { ipcErrorMessage } from '@/lib/ipcError'
import { isComputerLink, parseDesktopLink } from '@shared/desktop-link'
import type { RuntimeInfo, SshConnectionInput } from '@shared/ipc-contract'
import { t } from '@/i18n'

/** Null adds a runtime. */
const props = defineProps<{ runtime: RuntimeInfo | null }>()
const emit = defineEmits<{ close: [] }>()
const { save } = useRuntimeConnections()

const connection = props.runtime?.connection
const METHODS = [
  { id: 'link', icon: Link, title: 'settings.runtime.linkMethod', hint: 'settings.runtime.linkMethodHint' },
  { id: 'ssh', icon: SquareTerminal, title: 'settings.runtime.sshMethod', hint: 'settings.runtime.sshMethodHint' },
] as const
const method = ref<'link' | 'ssh'>('link')
const form = ref({
  pairingLink: '',
  managedInstall: !!connection?.managedInstall,
  name: connection?.name ?? '',
  target: connection?.target ?? '',
  profile: connection?.profile ?? '',
  remoteCommand: connection?.remoteCommand ?? '',
  alternates: (connection?.alternateTargets ?? []).join('\n'),
})
const error = ref<string | null>(null)

const byLink = computed(() => !props.runtime && method.value === 'link')
// A second route must reach the same runtime, which takes an ID from an earlier connection.
const routable = !!connection?.instanceId && !connection.environment
const fields = computed(() => {
  // The rest of an environment's connection comes from the runtime that manages it.
  if (connection?.environment) return ['name'] as const
  return byLink.value ? ['name'] as const : ['target', 'name', 'profile', 'remoteCommand'] as const
})
const link = computed(() => parseDesktopLink(form.value.pairingLink))
const canSave = computed(() => !save.isPending.value
  && (!form.value.pairingLink.trim() || !!link.value)
  && (byLink.value ? !!link.value : !!form.value.target.trim()))

async function submit() {
  if (!canSave.value) return
  const { target, pairingLink, managedInstall, alternates } = form.value
  const input: SshConnectionInput = { target: byLink.value ? '' : target.trim() }
  for (const key of fields.value) if (key !== 'target' && form.value[key].trim()) input[key] = form.value[key].trim()
  if (byLink.value || routable) if (pairingLink.trim()) input.pairingLink = pairingLink.trim()
  if (!byLink.value && managedInstall && !input.remoteCommand) input.managedInstall = true
  const targets = routable ? alternates.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : []
  if (targets.length) input.alternateTargets = targets
  error.value = null
  try {
    await save.mutateAsync({ id: props.runtime?.id ?? null, input })
    emit('close')
  } catch (cause) {
    error.value = ipcErrorMessage(cause)
  }
}
</script>

<template>
  <form class="space-y-4 rounded-lg border p-4 [container-type:inline-size]" data-testid="runtime-form" @submit.prevent="submit">
    <h3 class="text-sm font-medium">{{ runtime ? t('settings.runtime.editTitle') : t('settings.runtime.addTitle') }}</h3>

    <fieldset v-if="!runtime" class="grid gap-2 [@container_(min-width:32rem)]:grid-cols-2">
      <legend class="sr-only">{{ t('settings.runtime.method') }}</legend>
      <label v-for="option in METHODS" :key="option.id" :data-testid="`runtime-method-${option.id}`"
        class="flex cursor-pointer items-start gap-3 rounded-md border p-3 focus-within:ring-2 focus-within:ring-ring"
        :class="method === option.id ? 'border-primary bg-primary/5' : 'hover:bg-muted/50'">
        <input v-model="method" type="radio" name="runtime-method" :value="option.id" class="sr-only" />
        <component :is="option.icon" class="mt-0.5 size-4 shrink-0" :class="method === option.id ? 'text-primary' : 'text-muted-foreground'" aria-hidden="true" />
        <span class="min-w-0"><span class="block text-sm font-medium">{{ t(option.title) }}</span>
          <span class="block text-xs text-muted-foreground">{{ t(option.hint) }}</span></span>
      </label>
    </fieldset>

    <div v-if="byLink || routable" class="space-y-1.5">
      <label for="runtime-link" class="block text-xs font-medium">{{ byLink ? t('settings.remote.pairingLink') : t('settings.runtime.linkRoute') }}</label>
      <input id="runtime-link" v-model="form.pairingLink" data-testid="runtime-link" type="password" autocomplete="new-password" spellcheck="false" placeholder="agentkeeper://pair?…"
        aria-describedby="runtime-link-status" :aria-invalid="!!form.pairingLink.trim() && !link"
        class="block w-full rounded-md border border-input bg-background px-3 py-1.5 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      <div id="runtime-link-status" role="status" class="text-xs">
        <div v-if="link" class="space-y-1 rounded-md bg-muted/50 px-3 py-2" data-testid="runtime-link-preview">
          <p class="text-sm font-medium">{{ link.identity }}</p>
          <p v-for="url in link.urls" :key="url" class="break-all font-mono text-muted-foreground">{{ url }}</p>
          <p v-if="isComputerLink(link)">{{ t('settings.runtime.linkFull') }}</p>
          <p v-else class="text-amber-700 dark:text-amber-400">{{ t('settings.runtime.limited') }}</p>
        </div>
        <p v-else-if="form.pairingLink.trim()" class="text-destructive">{{ t('settings.runtime.invalidLink') }}</p>
        <i18n-t v-else keypath="settings.runtime.linkWhere" tag="p" class="text-muted-foreground">
          <template #command><code class="whitespace-nowrap font-mono">agentkeeperd pair --computer --enable</code></template>
        </i18n-t>
      </div>
    </div>

    <div class="grid gap-2 [@container_(min-width:32rem)]:grid-cols-[10rem_1fr] [@container_(min-width:32rem)]:items-center">
      <template v-for="field in fields" :key="field">
        <label :for="`runtime-${field}`" class="text-xs font-medium">{{ t(`settings.runtime.${field}`) }}</label>
        <input :id="`runtime-${field}`" v-model="form[field]" :data-testid="`runtime-${field}`" type="text" spellcheck="false" autocomplete="off"
          :required="field === 'target'" :placeholder="t(`settings.runtime.${field}Placeholder`)"
          class="rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :class="field !== 'name' && 'font-mono'" />
      </template>
    </div>
    <label v-if="!byLink && !connection?.environment && !form.remoteCommand && form.target && !form.target.startsWith('https://')" class="flex items-center gap-2 text-xs">
      <input v-model="form.managedInstall" type="checkbox" />{{ t('settings.runtime.install') }}
    </label>
    <label v-if="routable" class="block space-y-1 text-xs">
      <span class="font-medium">{{ t('settings.runtime.alternateTargets') }}</span>
      <textarea v-model="form.alternates" rows="2" spellcheck="false" autocomplete="off" data-testid="runtime-alternates"
        class="block w-full rounded-md border border-input bg-background px-3 py-1.5 font-mono text-sm" />
      <span class="block text-muted-foreground">{{ t('settings.runtime.alternateHint') }}</span>
    </label>

    <p v-if="error" class="text-xs text-destructive" role="alert" data-testid="runtime-form-error">{{ error }}</p>
    <div class="flex flex-wrap items-center gap-2">
      <Button type="submit" size="sm" :disabled="!canSave" data-testid="runtime-save">{{ runtime ? t('common.action.save') : t('settings.runtime.add') }}</Button>
      <Button type="button" size="sm" variant="ghost" @click="emit('close')">{{ t('common.action.cancel') }}</Button>
      <span v-if="!byLink && !connection?.environment" class="text-xs text-muted-foreground">{{ t('settings.runtime.addNote') }}</span>
    </div>
  </form>
</template>
