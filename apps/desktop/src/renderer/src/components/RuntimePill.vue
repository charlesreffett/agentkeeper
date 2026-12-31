<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ServerIcon } from '@/components/icons/app-icons'
import { SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar'
import { useRuntimesStore } from '@/stores/runtimes'
import { openSettings } from '@/lib/settingsNavigation'
import { runtimeFailureText } from '@/lib/runtimeFailure'
import type { RuntimeInfo } from '@shared/ipc-contract'
import { formatters, t } from '@/i18n'

const router = useRouter()
const route = useRoute()
const runtimes = useRuntimesStore()

const servers = computed(() => runtimes.listed.filter((runtime) => runtime.kind !== 'local'))
const suspended = computed(() => servers.value.filter((runtime) => runtime.connection?.paused))
const down = computed(() => servers.value.filter((runtime) => runtime.state !== 'connected' && !runtime.connection?.paused))
const failed = computed(() => down.value.find((runtime) => runtime.failure))
const outdated = computed(() => servers.value.filter((runtime) => runtime.outdated))
const label = computed(() => servers.value.length === 1
  ? servers.value[0]!.label
  : t('shell.runtime.servers', { count: formatters.value.number(servers.value.length) }, servers.value.length))
const names = (list: RuntimeInfo[]) => formatters.value.list(list.map((runtime) => runtime.label))
const tooltip = computed(() => {
  if (failed.value?.failure) return `${failed.value.label}: ${runtimeFailureText(failed.value.failure)}`
  if (down.value.length) return t('shell.runtime.unreachable', { label: names(down.value) })
  if (outdated.value.length) return t('settings.runtime.outdatedTitle', { label: names(outdated.value) })
  if (suspended.value.length) return t('shell.runtime.suspended', { label: names(suspended.value) })
  return t('shell.runtime.badge', { label: names(servers.value) })
})
</script>

<template>
  <SidebarMenuItem v-if="servers.length">
    <SidebarMenuButton size="sm" :tooltip="tooltip" :aria-label="tooltip" data-testid="runtime-pill" :data-down="down.length" @click="void openSettings(router, route)">
      <span class="relative flex w-8 shrink-0 items-center justify-center">
        <ServerIcon class="size-4" />
        <span class="absolute right-1 top-0 size-1.5 rounded-full" :class="failed ? 'bg-destructive' : down.length || outdated.length ? 'bg-amber-500' : suspended.length === servers.length ? 'bg-muted-foreground' : 'bg-emerald-500'" aria-hidden="true" />
      </span>
      <span class="flex-1 truncate">{{ label }}</span>
    </SidebarMenuButton>
  </SidebarMenuItem>
</template>
