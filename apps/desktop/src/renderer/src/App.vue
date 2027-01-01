<script setup lang="ts">
import GlobalSearchDialog from '@/components/session/GlobalSearchDialog.vue'
import { i18nState, t } from '@/i18n'
import { ipcErrorMessage } from '@/lib/ipcError'
import { runtimeFailureText } from '@/lib/runtimeFailure'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { toast } from 'vue-sonner'
import ProjectActionNotices from '@/components/project/ProjectActionNotices.vue'
import TaskCleanupDialog from '@/components/project/TaskCleanupDialog.vue'
import { useTaskCleanup } from '@/composables/useTaskCleanup'
import { useInboxBadge } from '@/composables/useAttentionInbox'
import AppLayout from '@/components/AppLayout.vue'
import { Toaster } from '@/components/ui/sonner'
import QueryDevtools from '@/components/QueryDevtools.vue'
import { useLayoutStore } from '@/stores/layout'
import { useUIContributionsStore } from '@/stores/uiContributions'
import { queryKeys } from '@/lib/queryKeys'
import { invalidatePlugins } from '@/lib/pluginMachines'
import { useRuntimesStore } from '@/stores/runtimes'
import type { CleanupOffer } from '@shared/ipc-contract'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '@shared/runtime-identity'
import PluginInstallModal from '@/views/plugins/PluginInstallModal.vue'
import RemoteFolderDialog from '@/components/project/RemoteFolderDialog.vue'
import type { PluginManifest } from '@agentkeeper/sdk'

const isDev = import.meta.env.DEV

const layoutStore = useLayoutStore()
const uiStore = useUIContributionsStore()
const queryClient = useQueryClient()
const taskCleanup = useTaskCleanup()
useInboxBadge()
let cleanupOfferListener: (() => void) | null = null
let cleanupRuntimeStatus: (() => void) | null = null
let cleanupSettingsChanged: (() => void) | null = null
let cleanupProjectsChanged: (() => void) | null = null
let stopOffers: (() => void) | null = null
const runtimes = useRuntimesStore()
// A first connection is not news; only one that comes back is.
const troubled = new Set<RuntimeId>()

async function retryRuntime(runtimeId: RuntimeId) {
  try { await window.agentkeeper.runtime.reconnect(runtimeId) } catch (error) { toast.error(ipcErrorMessage(error)) }
}

function offerCleanup(offer: CleanupOffer) {
  toast(offer.title, { action: { label: t('projectActions.cleanup.offer'), onClick: () => void taskCleanup.preview(offer.scope) } })
}

const outdatedSeen = new Set<string>()
let stopOutdated: (() => void) | null = null

function warnOutdated() {
  for (const { id, label, runtime, outdated } of runtimes.connected) {
    const seen = `${id} ${runtime?.version}`
    if (!outdated || outdatedSeen.has(seen)) continue
    outdatedSeen.add(seen)
    toast.warning(t('settings.runtime.outdatedTitle', { label }), {
      id: `runtime-outdated-${id}`,
      description: t('settings.runtime.outdatedDetail', { version: runtime?.version ?? '?', app: outdated.appVersion }),
      duration: 15_000,
    })
  }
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
    void invalidatePlugins(queryClient)
  } catch (error) {
    toast.error(t('shell.plugins.installFailed'), { description: error instanceof Error ? error.message : String(error) })
  } finally {
    confirmingOpenFile.value = false
  }
}

// Plugin manifests come back with `%key%` labels resolved for the current language.
watch(() => i18nState.value?.locale, (locale, previous) => {
  if (previous !== undefined && locale !== previous) void invalidatePlugins(queryClient)
})

onMounted(async () => {
  cleanupUiContribution = window.agentkeeper.plugins.onUiContribution((data, runtimeId) => {
    const message = data as unknown as {
      action?: 'add' | 'remove'
      pluginId?: string
      registrationId?: string
      slot?: string
      contribution?: unknown
    }
    if (!message.pluginId) return
    if (message.action === 'remove' && message.registrationId) {
      uiStore.remove(runtimeId, message.pluginId, message.registrationId)
      return
    }
    if (!message.slot || message.contribution === undefined) return
    const contributionId = typeof message.contribution === 'object' && message.contribution !== null
      ? String((message.contribution as { id?: unknown }).id ?? '')
      : ''
    const registrationId = message.registrationId ?? `${message.slot}:${contributionId}`
    uiStore.contribute(runtimeId, message.pluginId, registrationId, message.slot, message.contribution)
  })

  cleanupPluginLifecycle = window.agentkeeper.plugins.onEvent((event, payload, runtimeId) => {
    if (['plugin.activated', 'plugin.deactivated', 'plugin.updated', 'plugin.uninstalled', 'plugin.healthy', 'plugin.unhealthy', 'settings.changed'].includes(event)) {
      void invalidatePlugins(queryClient)
    }
    // Keep contributions (especially Settings) mounted while unhealthy so a
    // user can repair missing or invalid plugin credentials.
    if (event !== 'plugin.deactivated' && event !== 'plugin.uninstalled') return
    const pluginId = (payload as { pluginId?: unknown })?.pluginId
    if (typeof pluginId === 'string') uiStore.revokePlugin(runtimeId, pluginId)
  })

  void window.agentkeeper.plugins.replayUiContributions().catch(console.error)

  cleanupSettingsChanged = window.agentkeeper.settings.onChanged((runtimeId) => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.settings.client() })
    void queryClient.invalidateQueries({ queryKey: queryKeys.settings.runtime(runtimeId) })
  })
  cleanupProjectsChanged = window.agentkeeper.projects.onChanged((runtimeId) => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.projects.list(runtimeId) })
  })
  stopOutdated = watch(() => runtimes.connected, warnOutdated, { immediate: true })
  cleanupRuntimeStatus = window.agentkeeper.runtime.onStatus(({ runtimeId, state, error, failure }) => {
    const id = `runtime-status-${runtimeId}`
    const local = runtimeId === LOCAL_RUNTIME_ID
    const label = runtimes.labelOf(runtimeId)
    if (state === 'connected' || state === 'resynced') {
      if (troubled.delete(runtimeId)) toast.success(local ? t(`shell.runtime.${state === 'resynced' ? 'resynced' : 'reconnected'}`) : t('shell.runtime.serverReconnected', { label }), { id })
      // Events published while disconnected were replayed or lost, and queries
      // that failed during the outage would otherwise stay in their error state.
      void queryClient.invalidateQueries({ queryKey: queryKeys.runtime.all(runtimeId) })
      return
    }
    // Every failed attempt is reported; one message per outage is enough.
    if (state === 'reconnecting' && troubled.has(runtimeId)) return
    troubled.add(runtimeId)
    if (state === 'restarting' && local) toast.loading(t('shell.runtime.restarting'), { id })
    else if (state === 'failed') toast.error(local ? t('shell.runtime.failed') : t('shell.runtime.serverFailed', { label }), {
      id,
      description: failure ? runtimeFailureText(failure, runtimes.byId.get(runtimeId)?.kind) : error,
      duration: Infinity,
      action: { label: t('settings.runtime.retry'), onClick: () => void retryRuntime(runtimeId) },
    })
    else if (!local) toast.warning(t('shell.runtime.unreachable', { label }), { id })
  })
  cleanupOfferListener = window.agentkeeper.taskCleanup.onOffer(offerCleanup)
  const offered = new Set<RuntimeId>()
  stopOffers = watch(() => runtimes.connected.map((runtime) => runtime.id), (ids) => {
    for (const id of ids) {
      if (offered.has(id)) continue
      offered.add(id)
      void window.agentkeeper.taskCleanup.offers(id).then((offers) => offers.forEach(offerCleanup)).catch(() => offered.delete(id))
    }
  }, { immediate: true })
  const settings = await window.agentkeeper.settings.get()
  layoutStore.initTheme(settings)

  // Global handler: install .akp files opened via Finder or second-instance argv
  cleanupOpenFile = window.agentkeeper.plugins.onOpenFile(async (filePath) => {
    try {
      closeOpenFileReview()
      const pending = await window.agentkeeper.plugins.prepareAkpInstall(LOCAL_RUNTIME_ID, { filePath })
      openFileToken.value = pending.token
      openFileManifest.value = pending.manifest
    } catch (e) {
      toast.error(t('shell.plugins.reviewFailed'), { description: e instanceof Error ? e.message : String(e) })
    }
  })
})

onUnmounted(() => {
  cleanupOfferListener?.()
  stopOffers?.()
  cleanupRuntimeStatus?.()
  stopOutdated?.()
  cleanupSettingsChanged?.()
  cleanupProjectsChanged?.()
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
    :runtime-id="LOCAL_RUNTIME_ID"
    :open="true"
    :manifest="openFileManifest"
    @update:open="(open) => { if (!open) closeOpenFileReview() }"
    @confirm="confirmOpenFileInstall"
  />
  <QueryDevtools v-if="isDev" />
</template>
