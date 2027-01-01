<script setup lang="ts">
import { ref } from 'vue'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { useRemoteDevices } from '@/composables/useRemoteAccess'
import { formatRelativeTime } from '@/lib/format'
import type { RemoteDevice } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

const props = defineProps<{ runtimeId: RuntimeId }>()
const { devices, revoke } = useRemoteDevices(props.runtimeId)
const confirming = ref<string | null>(null)

const role = (device: RemoteDevice) => (device.scopes.includes('owner') ? 'computer' : device.scopes.includes('admin') ? 'admin' : device.scopes.includes('control') ? 'control' : 'read')

function lastSeen(device: RemoteDevice): string {
  if (device.connected) return t('settings.remote.connected')
  return device.lastUsedAt ? t('settings.remote.lastUsed', { time: formatRelativeTime(device.lastUsedAt) }) : t('settings.remote.neverUsed')
}

async function run(device: RemoteDevice) {
  confirming.value = null
  try {
    await revoke.mutateAsync(device.id)
    toast.success(t('settings.remote.revoked', { name: device.name }))
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  }
}
</script>

<template>
  <p v-if="!devices?.length" class="text-xs text-muted-foreground">{{ t('settings.remote.noDevices') }}</p>
  <ul v-else class="divide-y divide-border rounded-md border border-border">
    <li v-for="device in devices" :key="device.id" class="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
      <div class="min-w-0">
        <p class="truncate text-sm font-medium">{{ device.name }}</p>
        <p class="text-xs text-muted-foreground">
          {{ t(`settings.remote.deviceRoles.${role(device)}`) }} ·
          <template v-if="role(device) === 'control'">{{ t(`settings.remote.accessLevels.${device.maxAccess}`) }} ·</template>
          {{ lastSeen(device) }}
          <template v-if="device.pairedBy"> · {{ t('settings.remote.pairedByDevice', { name: devices.find(d => d.id === device.pairedBy)?.name ?? t('settings.remote.removedDevice') }) }}</template>
        </p>
      </div>
      <div v-if="confirming === device.id" class="flex gap-2">
        <Button size="sm" variant="destructive" @click="run(device)">{{ t('settings.remote.revoke') }}</Button>
        <Button size="sm" variant="ghost" @click="confirming = null">{{ t('common.action.cancel') }}</Button>
      </div>
      <Button v-else size="sm" variant="outline" :aria-label="t('settings.remote.revokeNamed', { name: device.name })" @click="confirming = device.id">{{ t('settings.remote.revoke') }}</Button>
    </li>
  </ul>
</template>
