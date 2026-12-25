<script setup lang="ts">
import GlobalSearchDialog from '@/components/session/GlobalSearchDialog.vue'
import { i18nState, t } from '@/i18n'
import { runtimeFailureText } from '@/lib/runtimeFailure'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { toast } from 'vue-sonner'
import ProjectActionNotices from '@/components/project/ProjectActionNotices.vue'
import TaskCleanupDialog from '@/components/project/TaskCleanupDialog.vue'
import { useTaskCleanup } from '@/composables/useTaskCleanup'
import AppLayout from '@/components/AppLayout.vue'
import { Toaster } from '@/components/ui/sonner'
import QueryDevtools from '@/components/QueryDevtools.vue'
import { useLayoutStore } from '@/stores/layout'
import { useUIContributionsStore } from '@/stores/uiContributions'
import { queryKeys } from '@/lib/queryKeys'
import PluginInstallModal from '@/views/plugins/PluginInstallModal.vue'
import RemoteFolderDialog from '@/components/project/RemoteFolderDialog.vue'
import type { PluginManifest } from '@agentkeeper/sdk'

const isDev = import.meta.env.DEV

const layoutStore = useLayoutStore()
const uiStore = useUIContributionsStore()
const queryClient = useQueryClient()
const taskCleanup = useTaskCleanup()
let cleanupOfferListener: (() => void) | null = null
let cleanupRuntimeStatus: (() => void) | null = null
let cleanupSettingsChanged: (() => void) | null = null
const RUNTIME_TOAST_ID = 'runtime-status'

async function warnIfRuntimeOutdated(): Promise<void> {
  const info = await window.agentkeeper.runtime.info()
  if (!info.outdated) return
  toast.warning(t('settings.runtime.outdatedTitle'), {
    id: 'runtime-outdated',
    description: t('settings.runtime.outdatedDetail', { version: info.runtime?.version ?? '?', app: info.outdated.appVersion }),
    duration: 15_000,
  })
}

let cleanupOpenFile: (() => void) | null = null
let cleanupUiContribution: (() => void) | null = null
let cleanupPluginLifecycle: (() => void) | null = null
const openFileManifest = ref<PluginManifest | null>(null)
const openFileToken = ref<string | null>(null)
const confirmingOpenFile = ref(false)

function closeOpenFileReview() {
  if (openFileToken.value) void window.agentkeeper.plugins.cancelAkpInstall(openFileToken.value)
  openFileToken.value = null
  openFileManifest.value = null
}

async function confirmOpenFileInstall() {
  if (!openFileToken.value || confirmingOpenFile.value) return
  confirmingOpenFile.value = true
  const token = openFileToken.value
  try {
    await window.agentkeeper.plugins.confirmAkpInstall(token)
    openFileToken.value = null
    openFileManifest.value = null
    toast.success(t('shell.plugins.installed'))
    void queryClient.invalidateQueries({ queryKey: queryKeys.plugins.all })
  } catch (error) {
    toast.error(t('shell.plugins.installFailed'), { description: error instanceof Error ? error.message : String(error) })
  } finally {
    confirmingOpenFile.value = false
  }
}

// Plugin manifests come back with `%key%` labels resolved for the current language.
watch(() => i18nState.value?.locale, (locale, previous) => {
  if (previous !== undefined && locale !== previous) void queryClient.invalidateQueries({ queryKey: queryKeys.plugins.all })
})

onMounted(async () => {
  cleanupUiContribution = window.agentkeeper.plugins.onUiContribution((data) => {
    const message = data as unknown as {
      action?: 'add' | 'remove'
      pluginId?: string
      registrationId?: string
      slot?: string
      contribution?: unknown
    }
    if (!message.pluginId) return
    if (message.action === 'remove' && message.registrationId) {
      uiStore.remove(message.pluginId, message.registrationId)
      return
    }
    if (!message.slot || message.contribution === undefined) return
    const contributionId = typeof message.contribution === 'object' && message.contribution !== null
      ? String((message.contribution as { id?: unknown }).id ?? '')
      : ''
    const registrationId = message.registrationId ?? `${message.slot}:${contributionId}`
    uiStore.contribute(message.pluginId, registrationId, message.slot, message.contribution)
  })

  cleanupPluginLifecycle = window.agentkeeper.plugins.onEvent((event, payload) => {
    if (['plugin.activated', 'plugin.deactivated', 'plugin.updated', 'plugin.uninstalled'].includes(event)) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.plugins.list() })
    }
    // Keep contributions (especially Settings) mounted while unhealthy so a
    // user can repair missing or invalid plugin credentials.
    if (event !== 'plugin.deactivated' && event !== 'plugin.uninstalled') return
    const pluginId = (payload as { pluginId?: unknown })?.pluginId
    if (typeof pluginId === 'string') uiStore.revokePlugin(pluginId)
  })

  void window.agentkeeper.plugins.replayUiContributions().catch(console.error)

  cleanupSettingsChanged = window.agentkeeper.settings.onChanged(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.settings.all() })
  })
  void warnIfRuntimeOutdated().catch((error: unknown) => console.warn('[runtime] version check failed:', error))
  cleanupRuntimeStatus = window.agentkeeper.runtime.onStatus((status) => {
    if (status.state === 'reconnecting') return
    if (status.state === 'connected' || status.state === 'resynced') void warnIfRuntimeOutdated().catch((error: unknown) => console.warn('[runtime] version check failed:', error))
    if (status.state === 'restarting') toast.loading(t('shell.runtime.restarting'), { id: RUNTIME_TOAST_ID })
    else if (status.state === 'failed') {
      toast.error(status.failure ? runtimeFailureText(status.failure) : t('shell.runtime.failed'), {
        id: RUNTIME_TOAST_ID,
        description: status.error,
        duration: Infinity,
        action: { label: t('settings.runtime.retry'), onClick: () => void window.agentkeeper.runtime.retry() },
      })
    }
    else if (status.state === 'resynced') toast.success(t('shell.runtime.resynced'), { id: RUNTIME_TOAST_ID })
    else {
      toast.success(t('shell.runtime.reconnected'), { id: RUNTIME_TOAST_ID })
      // Events published while disconnected were replayed, but queries that
      // failed during the outage would otherwise stay in their error state.
      void queryClient.invalidateQueries()
    }
  })
  cleanupOfferListener = window.agentkeeper.taskCleanup.onOffer((offer) => {
    toast(offer.title, { action: { label: t('projectActions.cleanup.offer'), onClick: () => void taskCleanup.preview(offer.scope) } })
  })
  for (const offer of await window.agentkeeper.taskCleanup.offers()) {
    toast(offer.title, { action: { label: t('projectActions.cleanup.offer'), onClick: () => void taskCleanup.preview(offer.scope) } })
  }
  const settings = await window.agentkeeper.settings.get()
  layoutStore.initTheme(settings)

  // Global handler: install .akp files opened via Finder or second-instance argv
  cleanupOpenFile = window.agentkeeper.plugins.onOpenFile(async (filePath) => {
    try {
      closeOpenFileReview()
      const pending = await window.agentkeeper.plugins.prepareAkpInstall({ filePath })
      openFileToken.value = pending.token
      openFileManifest.value = pending.manifest
    } catch (e) {
      toast.error(t('shell.plugins.reviewFailed'), { description: e instanceof Error ? e.message : String(e) })
    }
  })
})

onUnmounted(() => {
  cleanupOfferListener?.()
  cleanupRuntimeStatus?.()
  cleanupSettingsChanged?.()
  closeOpenFileReview()
  cleanupOpenFile?.()
  cleanupUiContribution?.()
  cleanupPluginLifecycle?.()
})
</script>

<template>
  <GlobalSearchDialog />
  <AppLayout />
  <Toaster :theme="layoutStore.resolvedTheme" position="bottom-right" />
  <ProjectActionNotices />
  <TaskCleanupDialog />
  <RemoteFolderDialog />
  <PluginInstallModal
    v-if="openFileManifest"
    :open="true"
    :manifest="openFileManifest"
    @update:open="(open) => { if (!open) closeOpenFileReview() }"
    @confirm="confirmOpenFileInstall"
  />
  <QueryDevtools v-if="isDev" />
</template>
