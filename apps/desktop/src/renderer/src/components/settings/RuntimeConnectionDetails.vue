<script setup lang="ts">
import { Bell, BellOff } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Pencil, X } from '@/components/icons/app-icons'
import { useNotificationMutes } from '@/composables/useNotificationMutes'
import { useRuntimeConnections } from '@/composables/useRuntimes'
import { ipcErrorMessage } from '@/lib/ipcError'
import { useRuntimesStore } from '@/stores/runtimes'
import type { RuntimeInfo } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

const props = defineProps<{ runtime: RuntimeInfo }>()
const emit = defineEmits<{ environments: [manager: RuntimeId]; edit: [runtime: RuntimeInfo] }>()
const runtimes = useRuntimesStore()
const { mutes, setMuted } = useNotificationMutes()
const { remove, setEnabled } = useRuntimeConnections()

async function run(action: Promise<unknown>) {
  try { await action } catch (error) { toast.error(ipcErrorMessage(error)) }
}

function removeRuntime() {
  if (window.confirm(t('settings.runtime.confirmRemove', { label: props.runtime.label }))) void run(remove.mutateAsync(props.runtime.id))
}
</script>

<template>
  <div class="space-y-4 text-sm" data-testid="runtime-connection-details">
    <p v-if="runtime.runtime" class="break-words text-muted-foreground">{{ t('settings.runtime.details', { owner: runtime.runtime.owner, host: runtime.runtime.host, profile: runtime.runtime.profile, version: runtime.runtime.version }) }}</p>
    <dl v-if="runtime.connection && !runtime.connection.environment" class="space-y-1">
      <dt class="text-muted-foreground">{{ t('settings.runtime.target') }}</dt>
      <dd class="break-all font-mono text-xs">{{ runtime.connection.target }}</dd>
      <template v-if="runtime.connection.alternateTargets?.length">
        <dt class="pt-1 text-muted-foreground">{{ t('settings.runtime.alternateTargets') }}</dt>
        <dd v-for="target in runtime.connection.alternateTargets" :key="target" class="break-all font-mono text-xs">{{ target }}</dd>
        <template v-if="runtime.activeTarget">
          <dt class="pt-1 text-muted-foreground">{{ t('settings.machineLinks.routeInUse') }}</dt>
          <dd class="break-all font-mono text-xs">{{ runtime.activeTarget }}</dd>
        </template>
      </template>
    </dl>
    <button v-if="runtime.connection?.environment" type="button" class="text-muted-foreground hover:underline"
      :disabled="!runtimes.listed.some(r => r.id === runtime.connection?.environment?.managedBy)"
      @click="emit('environments', runtime.connection.environment.managedBy)">
      {{ t('settings.sections.environments') }} · {{ runtimes.describe(runtime.connection.environment.managedBy) }}
    </button>
    <div class="flex flex-wrap items-center gap-2">
      <label v-if="runtime.connection" class="mr-2 flex items-center gap-2">
        <Switch data-testid="runtime-enabled" :model-value="runtime.connection.enabled" :aria-label="t('settings.runtime.enabled', { label: runtime.label })" @update:model-value="(enabled: boolean) => run(setEnabled.mutateAsync({ id: runtime.id, enabled }))" />
        {{ t('settings.runtime.enabled', { label: runtime.label }) }}
      </label>
      <Button size="sm" variant="outline" class="gap-1.5" data-testid="runtime-mute" :aria-pressed="mutes.runtimes.includes(runtime.id)" @click="setMuted('runtimes', runtime.id, !mutes.runtimes.includes(runtime.id))">
        <component :is="mutes.runtimes.includes(runtime.id) ? BellOff : Bell" class="size-3.5" />{{ t('settings.general.muteMachine', { label: runtime.label }) }}
      </Button>
      <template v-if="runtime.connection">
        <Button size="sm" variant="outline" class="gap-1.5" data-testid="runtime-edit" @click="emit('edit', runtime)"><Pencil class="size-3.5" />{{ t('settings.runtime.edit', { label: runtime.label }) }}</Button>
        <Button size="sm" variant="outline" class="gap-1.5 text-destructive" data-testid="runtime-remove" @click="removeRuntime"><X class="size-3.5" />{{ t('settings.runtime.remove', { label: runtime.label }) }}</Button>
      </template>
    </div>
  </div>
</template>
