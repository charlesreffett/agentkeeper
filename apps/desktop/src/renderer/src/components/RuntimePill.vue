<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ServerIcon } from '@/components/icons/app-icons'
import { SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar'
import { useRuntimesStore } from '@/stores/runtimes'
import { openSettings } from '@/lib/settingsNavigation'
import { formatters, t } from '@/i18n'

const router = useRouter()
const route = useRoute()
const runtimes = useRuntimesStore()

const servers = computed(() => runtimes.listed.filter((runtime) => runtime.kind === 'ssh'))
const down = computed(() => servers.value.filter((runtime) => runtime.state !== 'connected'))
const label = computed(() => servers.value.length === 1
  ? servers.value[0]!.label
  : t('shell.runtime.servers', { count: formatters.value.number(servers.value.length) }, servers.value.length))
const tooltip = computed(() => down.value.length
  ? t('shell.runtime.unreachable', { label: formatters.value.list(down.value.map((runtime) => runtime.label)) })
  : t('shell.runtime.badge', { label: formatters.value.list(servers.value.map((runtime) => runtime.label)) }))
</script>

<template>
  <SidebarMenuItem v-if="servers.length">
    <SidebarMenuButton size="sm" :tooltip="tooltip" :aria-label="tooltip" data-testid="runtime-pill" :data-down="down.length" @click="void openSettings(router, route)">
      <span class="relative flex w-8 shrink-0 items-center justify-center">
        <ServerIcon class="size-4" />
        <span class="absolute right-1 top-0 size-1.5 rounded-full" :class="down.length ? 'bg-amber-500' : 'bg-emerald-500'" aria-hidden="true" />
      </span>
      <span class="flex-1 truncate">{{ label }}</span>
    </SidebarMenuButton>
  </SidebarMenuItem>
</template>
