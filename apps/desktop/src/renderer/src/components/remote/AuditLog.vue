<script setup lang="ts">
import { useRemoteAudit } from '@/composables/useRemoteAccess'
import { formatRelativeTime } from '@/lib/format'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

const props = defineProps<{ runtimeId: RuntimeId }>()
const { entries } = useRemoteAudit(props.runtimeId)
</script>

<template>
  <p v-if="!entries?.length" class="text-xs text-muted-foreground">{{ t('settings.remote.noActivity') }}</p>
  <div v-else class="max-h-80 overflow-auto rounded-md border border-border" tabindex="0" :aria-label="t('settings.remote.activityTitle')">
    <table class="w-full text-left text-xs">
      <thead class="sticky top-0 bg-background">
        <tr class="border-b border-border">
          <th v-for="column in (['time', 'token', 'action', 'result', 'from'] as const)" :key="column" scope="col" class="px-3 py-2 font-medium">{{ t(`settings.remote.columns.${column}`) }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="entry in entries" :key="entry.id" class="border-b border-border/50 last:border-0">
          <td class="whitespace-nowrap px-3 py-1.5 text-muted-foreground">{{ formatRelativeTime(entry.createdAt) }}</td>
          <td class="max-w-40 truncate px-3 py-1.5">{{ entry.deviceName ?? entry.tokenName ?? t('settings.remote.unknownToken') }}</td>
          <td class="max-w-64 truncate px-3 py-1.5 font-mono" :title="entry.action">{{ entry.action }}</td>
          <td class="px-3 py-1.5" :class="entry.result === 'ok' ? '' : 'text-destructive'">{{ t(`settings.remote.results.${entry.result}`) }}</td>
          <td class="px-3 py-1.5 font-mono text-muted-foreground">{{ entry.address }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
