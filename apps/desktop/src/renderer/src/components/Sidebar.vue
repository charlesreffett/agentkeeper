<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useQuery } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import {
  LayoutDashboard,
  Grid,
  Activity,
  GitPullRequest,
  Layers,
  Network,
  Bot,
  Wand2,
  Sparkles,
  Terminal,
  Settings2,
  Map,
  Puzzle,
  Plug,
  ChartColumnBig,
} from '@/components/icons/app-icons'
import type { Component } from 'vue'
import IconSessions from '@/components/icons/IconSessions.vue'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
} from '@/components/ui/sidebar'
import { openSettings } from '@/lib/settingsNavigation'
import UsageLimitRing from '@/components/usage/UsageLimitRing.vue'
import AttentionInbox from '@/components/AttentionInbox.vue'
import UpdatesPill from '@/components/UpdatesPill.vue'
import RuntimePill from '@/components/RuntimePill.vue'
import { useUsageLimits } from '@/composables/useUsage'
import { shortWindowLabel, tightestWindow } from '@/lib/usagePace'
import { useSessionStore } from '@/stores/sessions'
import { useRuntimeSettings } from '@/composables/useSettingsQuery'
import { useRuntimesStore } from '@/stores/runtimes'
import { LOCAL_RUNTIME_ID, runtimeOf } from '@shared/runtime-identity'
import { formatters, t } from '@/i18n'

const router = useRouter()
const route = useRoute()
const { isMobile, setOpenMobile } = useSidebar()

const { data: pluginList } = useQuery({
  queryKey: queryKeys.plugins.list(),
  queryFn: () => window.agentkeeper.plugins.list(),
  staleTime: 30_000,
})

const iconMap: Record<string, Component> = {
  IconSessions,
  LayoutDashboard,
  Grid,
  Activity,
  GitPullRequest,
  Layers,
  Network,
  Bot,
  Wand2,
  Sparkles,
  Terminal,
  Settings2,
  Map,
  Puzzle,
  Plug,
  ChartColumnBig,
}

const coreItems = computed(() => [
  { id: 'sessions', label: t('shell.nav.sessions'), icon: 'IconSessions', path: '/sessions' },
  { id: 'planner', label: t('shell.nav.planner'), icon: 'Sparkles', path: '/planner' },
])

const workspaceItems = computed(() => [
  { id: 'agencies', label: t('shell.nav.agencies'), icon: 'Network', path: '/agencies' },
  { id: 'roles', label: t('shell.nav.roles'), icon: 'Bot', path: '/roles' },
  { id: 'skills', label: t('shell.nav.skills'), icon: 'Wand2', path: '/skills' },
  { id: 'commands', label: t('shell.nav.commands'), icon: 'Terminal', path: '/commands' },
])

const pluginItems = computed(() => {
  const fromManifests = (pluginList.value ?? [])
    .filter((plugin) => plugin.enabled)
    .flatMap((plugin) => (plugin.manifest.contributes?.navigation ?? []).map((item) => ({
      ...item,
      id: `${plugin.id}:${item.id}`,
      path: `/plugin/${encodeURIComponent(plugin.id)}/${item.route.replace(/^\/+/, '')}`,
      unhealthy: plugin.status === 'unhealthy',
    })))

  return fromManifests.sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
})

const { limits } = useUsageLimits('cached')
const sessionStore = useSessionStore()
const runtimes = useRuntimesStore()

// Limits are per plan, so the glance follows the harness you're working in:
// the open session's harness, otherwise the default harness of its machine.
const activeSession = computed(() => {
  const id = route.path.startsWith('/sessions/') ? String(route.params['id'] ?? '') : ''
  return id ? sessionStore.sessions[id] : undefined
})
const activeRuntimeId = computed(() => (activeSession.value ? runtimeOf(activeSession.value.localId) : LOCAL_RUNTIME_ID))
const { settings } = useRuntimeSettings(activeRuntimeId)
const activeHarnessId = computed(() => activeSession.value?.harnessId || settings.value?.harnessId || null)

// Readings older than the main-process threshold refresh in the background;
// the pushed update lands in the shared limits query.
watch([activeRuntimeId, activeHarnessId], ([runtimeId, id]) => {
  if (id && !runtimes.isOffline(runtimeId)) void window.agentkeeper.usage.getLimits(runtimeId, 'ifStale').catch(() => {})
}, { immediate: true })

const activeLimit = computed(() => {
  const entry = limits.value.find((e) => e.runtimeId === activeRuntimeId.value && e.harnessId === activeHarnessId.value)
  const name = entry?.harnessName ?? activeHarnessId.value ?? t('shell.usage.thisHarness')
  if (!entry?.snapshot?.available) return { name, tightest: null }
  return { name, tightest: tightestWindow(entry.snapshot.windows) }
})

const usageLabel = computed(() => {
  const tightest = activeLimit.value.tightest
  return tightest ? `${shortWindowLabel(tightest.window)} ${formatters.value.percent(tightest.pace.used / 100)}` : null
})

const usageTooltip = computed(() => {
  const { name, tightest } = activeLimit.value
  if (!tightest) return t('shell.usage.noLimits', { harness: name })
  const params = { harness: name, window: tightest.window.label, percent: formatters.value.percent(tightest.pace.used / 100) }
  return tightest.pace.status === 'over' && tightest.pace.severity !== 'normal'
    ? t('shell.usage.limitOverPace', params)
    : t('shell.usage.limit', params)
})

const usageLabelClass = computed(() => {
  const severity = activeLimit.value.tightest?.pace.severity
  return severity === 'critical' ? 'text-destructive' : severity === 'warning' ? 'text-warning' : 'text-muted-foreground'
})

function isActive(path: string): boolean {
  return route.path === path || route.path.startsWith(path + '/')
}

function openAppSettings() {
  if (isMobile.value) setOpenMobile(false)
  void openSettings(router, route)
}
</script>

<template>
  <Sidebar collapsible="icon" class="!h-full">
    <SidebarContent>
      <!-- Core navigation -->
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <AttentionInbox />
          </SidebarMenuItem>
          <SidebarMenuItem v-for="item in coreItems" :key="item.id">
            <SidebarMenuButton
              size="sm"
              :is-active="isActive(item.path)"
              :tooltip="item.label"
              @click="void router.push(item.path)"
            >
              <span class="flex w-8 shrink-0 items-center justify-center">
                <component :is="iconMap[item.icon]" class="size-5" />
              </span>
              <span>{{ item.label }}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>

      <!-- Plugin navigation -->
      <template v-if="pluginItems.length">
        <SidebarSeparator />
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem v-for="item in pluginItems" :key="item.id">
              <SidebarMenuButton
                size="sm"
                :is-active="isActive(item.path)"
                :tooltip="item.label"
                :class="item.unhealthy ? 'opacity-50' : ''"
                @click="void router.push(item.path)"
              >
                <!-- Fixed-width cell keeps the icon centered in both expand/collapse -->
                <span class="flex w-8 shrink-0 items-center justify-center">
                  <span class="relative size-5">
                    <component
                      :is="item.icon ? iconMap[item.icon] : null"
                      v-if="item.icon && iconMap[item.icon]"
                      class="size-5"
                    />
                    <span
                      v-if="item.unhealthy"
                      class="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-warning"
                    />
                  </span>
                </span>
                <span>{{ item.label }}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
      </template>

      <!-- Workspace navigation -->
      <SidebarSeparator />
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem v-for="item in workspaceItems" :key="item.id">
            <SidebarMenuButton
              size="sm"
              :is-active="isActive(item.path)"
              :tooltip="item.label"
              @click="void router.push(item.path)"
            >
              <span class="flex w-8 shrink-0 items-center justify-center">
                <component :is="iconMap[item.icon]" class="size-5" />
              </span>
              <span>{{ item.label }}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
    </SidebarContent>

    <SidebarFooter class="border-t border-sidebar-border">
      <SidebarMenu>
        <RuntimePill />
        <UpdatesPill />
        <SidebarMenuItem>
          <SidebarMenuButton
            size="sm"
            :tooltip="usageTooltip"
            :aria-label="usageTooltip"
            :is-active="isActive('/usage')"
            @click="void router.push('/usage')"
          >
            <span class="flex w-8 shrink-0 items-center justify-center">
              <UsageLimitRing :pace="activeLimit.tightest?.pace ?? null" />
            </span>
            <span class="flex-1">{{ t('shell.nav.usage') }}</span>
            <span v-if="usageLabel" class="text-xs tabular-nums" :class="usageLabelClass">{{ usageLabel }}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
        <SidebarMenuItem>
          <SidebarMenuButton
            size="sm"
            :tooltip="t('shell.nav.settings')"
            :aria-label="t('shell.nav.settings')"
            @click="openAppSettings"
          >
            <span class="flex w-8 shrink-0 items-center justify-center">
              <Settings2 class="size-5" />
            </span>
            <span>{{ t('shell.nav.settings') }}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarFooter>

    <SidebarRail />
  </Sidebar>
</template>
