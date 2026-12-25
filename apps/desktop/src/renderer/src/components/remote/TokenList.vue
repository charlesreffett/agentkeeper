<script setup lang="ts">
import { ref } from 'vue'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { useRemoteTokens } from '@/composables/useRemoteAccess'
import { formatRelativeTime } from '@/lib/format'
import type { RemoteToken } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { formatters, t } from '@/i18n'

const props = defineProps<{ runtimeId: RuntimeId }>()
const { tokens, revoke } = useRemoteTokens(props.runtimeId)
const confirming = ref<string | null>(null)

async function run(token: RemoteToken) {
  confirming.value = null
  try {
    await revoke.mutateAsync(token.id)
    toast.success(t('settings.remote.revoked', { name: token.name }))
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  }
}

function expiry(token: RemoteToken): string {
  if (token.expiresAt === null) return t('settings.remote.noExpiry')
  if (token.expiresAt <= Date.now()) return t('settings.remote.expired')
  return t('settings.remote.expiresOn', { date: formatters.value.date(token.expiresAt) })
}
</script>

<template>
  <p v-if="!tokens?.length" class="text-xs text-muted-foreground">{{ t('settings.remote.noTokens') }}</p>
  <ul v-else class="divide-y divide-border rounded-md border border-border">
    <li v-for="token in tokens" :key="token.id" class="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
      <div class="min-w-0">
        <p class="truncate text-sm font-medium">{{ token.name }}</p>
        <p class="text-xs text-muted-foreground">
          {{ t(`settings.remote.clients.${token.client}`) }} ·
          {{ token.scopes.map(s => t(`settings.remote.scopes.${s}`)).join(', ') }} ·
          {{ token.lastUsedAt ? t('settings.remote.lastUsed', { time: formatRelativeTime(token.lastUsedAt) }) : t('settings.remote.neverUsed') }} ·
          {{ expiry(token) }}
        </p>
      </div>
      <div v-if="confirming === token.id" class="flex gap-2">
        <Button size="sm" variant="destructive" @click="run(token)">{{ t('settings.remote.revoke') }}</Button>
        <Button size="sm" variant="ghost" @click="confirming = null">{{ t('common.action.cancel') }}</Button>
      </div>
      <Button v-else size="sm" variant="outline" :aria-label="t('settings.remote.revokeNamed', { name: token.name })" @click="confirming = token.id">{{ t('settings.remote.revoke') }}</Button>
    </li>
  </ul>
</template>
