<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ServerIcon } from '@/components/icons/app-icons'
import { SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar'
import { useRuntimeConnection } from '@/composables/useRuntimeConnection'
import { openSettings } from '@/lib/settingsNavigation'
import { runtimeFailureText } from '@/lib/runtimeFailure'
import { t } from '@/i18n'

const router = useRouter()
const route = useRoute()
const { info, isRemote } = useRuntimeConnection()

const connected = computed(() => info.value?.state === 'connected' || info.value?.state === 'resynced')
const label = computed(() => info.value ? t('shell.runtime.badge', { label: info.value.label }) : '')
const tooltip = computed(() => {
  if (!info.value) return ''
  if (info.value.failure) return runtimeFailureText(info.value.failure)
  if (info.value.outdated) return t('settings.runtime.outdatedTitle')
  return connected.value ? label.value : t('shell.runtime.unreachable', { label: info.value.label })
})
</script>

<template>
  <SidebarMenuItem v-if="isRemote && info">
    <SidebarMenuButton size="sm" :tooltip="tooltip" :aria-label="tooltip" data-testid="runtime-pill" @click="void openSettings(router, route)">
      <span class="relative flex w-8 shrink-0 items-center justify-center">
        <ServerIcon class="size-4" />
        <span class="absolute right-1 top-0 size-1.5 rounded-full" :class="info.failure ? 'bg-destructive' : connected && !info.outdated ? 'bg-emerald-500' : 'bg-amber-500'" aria-hidden="true" />
      </span>
      <span class="flex-1 truncate">{{ info.label }}</span>
    </SidebarMenuButton>
  </SidebarMenuItem>
</template>
