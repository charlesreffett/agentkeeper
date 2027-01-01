<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import CopyBlock from '@/components/remote/CopyBlock.vue'
import QrCode from '@/components/remote/QrCode.vue'
import { useRemoteDevices, useRemoteState } from '@/composables/useRemoteAccess'
import type { AccessLevel, DeviceScope, PairingCode } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

/** `computer` offers another desktop what SSH gives; otherwise the owner picks what a phone may do. */
const props = defineProps<{ runtimeId: RuntimeId; computer?: boolean }>()
type Role = 'read' | 'control' | 'admin'
const ROLES: Record<Role, DeviceScope[]> = { read: ['read'], control: ['read', 'control'], admin: ['read', 'control', 'admin'] }
const ACCESS = ['read', 'ask', 'edit'] as const satisfies readonly AccessLevel[]

const { state } = useRemoteState(props.runtimeId)
const { devices, pair, cancel } = useRemoteDevices(props.runtimeId)
const role = ref<Role>('control')
const access = ref<(typeof ACCESS)[number]>('ask')
const code = ref<PairingCode | null>(null)
const known = ref(new Set<string>())
const now = ref(Date.now())
const timer = setInterval(() => { now.value = Date.now() }, 1_000)

const secondsLeft = computed(() => (code.value ? Math.max(0, Math.ceil((code.value.expiresAt - now.value) / 1_000)) : 0))
const countdown = computed(() => `${Math.floor(secondsLeft.value / 60)}:${String(secondsLeft.value % 60).padStart(2, '0')}`)
const paired = computed(() => (code.value ? devices.value?.find((device) => !known.value.has(device.id)) ?? null : null))

async function submit() {
  try {
    known.value = new Set(devices.value?.map((device) => device.id))
    code.value = await pair.mutateAsync(props.computer
      ? { scopes: ['owner'], maxAccess: 'full', enable: true }
      : { scopes: ROLES[role.value], maxAccess: role.value === 'admin' ? 'full' : access.value })
    now.value = Date.now()
    pair.reset()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  }
}

function close() {
  const open = code.value
  code.value = null
  if (open && open.expiresAt > Date.now()) cancel.mutate(open.id)
}

onBeforeUnmount(() => {
  clearInterval(timer)
  // A code nobody can see any more should not stay usable.
  close()
})
</script>

<template>
  <div v-if="code" class="space-y-4 rounded-md border border-border p-4">
    <p class="text-sm font-medium">{{ t('settings.remote.actsAs', { identity: code.identity }) }}</p>
    <p v-if="paired" role="status" class="text-sm">{{ t('settings.remote.devicePaired', { name: paired.name }) }}</p>
    <p v-else-if="!secondsLeft" role="status" class="text-sm">{{ t('settings.remote.codeExpired') }}</p>
    <template v-else>
      <div v-if="computer" class="space-y-1 text-xs text-muted-foreground">
        <p>{{ t('settings.remote.computerLinkHint') }}</p>
        <p class="tabular-nums">{{ t('settings.remote.codeExpiresIn', { time: countdown }) }}</p>
      </div>
      <div v-else class="flex flex-wrap items-start gap-4">
        <QrCode :value="code.link" :label="t('settings.remote.deviceQrLabel')" />
        <div class="max-w-64 space-y-2 text-xs text-muted-foreground">
          <p>{{ t('settings.remote.deviceQrHint') }}</p>
          <p class="tabular-nums">{{ t('settings.remote.codeExpiresIn', { time: countdown }) }}</p>
        </div>
      </div>
      <CopyBlock :label="t('settings.remote.pairingLink')" :value="code.link" />
    </template>
    <Button size="sm" @click="close">{{ t('common.action.close') }}</Button>
  </div>

  <form v-else-if="computer" class="space-y-3" @submit.prevent="submit">
    <p v-if="state" class="text-xs text-muted-foreground">{{ t('settings.remote.computerHint', { identity: state.identity }) }}</p>
    <Button size="sm" variant="outline" type="submit" data-testid="computer-link-create" :disabled="pair.isPending.value">{{ t('settings.remote.createComputerLink') }}</Button>
  </form>

  <form v-else class="space-y-4 rounded-md border border-border p-4" @submit.prevent="submit">
    <div class="space-y-1">
      <p v-if="state" class="text-sm font-medium">{{ t('settings.remote.actsAs', { identity: state.identity }) }}</p>
      <p class="text-xs text-muted-foreground">{{ t('settings.remote.pairDeviceHint') }}</p>
    </div>
    <fieldset class="space-y-2">
      <legend class="text-xs font-medium">{{ t('settings.remote.permissions') }}</legend>
      <label v-for="option in (['read', 'control', 'admin'] as const)" :key="option" class="flex items-start gap-2 text-xs">
        <input v-model="role" type="radio" name="device-role" :value="option" class="mt-0.5 accent-primary" />
        <span><span class="font-medium">{{ t(`settings.remote.deviceRoles.${option}`) }}</span>
          <span class="block text-muted-foreground">{{ t(`settings.remote.deviceRoleHints.${option}`) }}</span></span>
      </label>
    </fieldset>
    <div v-if="role === 'control'" class="space-y-1">
      <label for="device-access" class="text-xs font-medium">{{ t('settings.remote.maxAccess') }}</label>
      <select id="device-access" v-model="access" aria-describedby="device-access-hint" class="block h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
        <option v-for="level in ACCESS" :key="level" :value="level">{{ t(`settings.remote.accessLevels.${level}`) }}</option>
      </select>
      <p id="device-access-hint" class="text-xs text-muted-foreground">{{ t('settings.remote.maxAccessHint') }}</p>
    </div>
    <Button size="sm" type="submit" :disabled="pair.isPending.value">{{ t('settings.remote.createDeviceCode') }}</Button>
  </form>
</template>
