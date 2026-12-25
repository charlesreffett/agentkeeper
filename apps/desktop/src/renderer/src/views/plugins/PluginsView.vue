<script setup lang="ts">
import { ref, reactive, computed, watch } from 'vue'
import { useQuery, useMutation, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import { formatters, t } from '@/i18n'
import { permissionLabel } from './plugin-permissions'
import { toast } from 'vue-sonner'
import { useRouter } from 'vue-router'
import type { PluginRecord, PluginSettingsOffer, UpdateAvailable } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { invalidatePlugins } from '@/lib/pluginMachines'
import { pluginMachine, pluginSettingsPage } from '@/lib/pluginSetup'
import { useRuntimesStore } from '@/stores/runtimes'
import type { PluginManifest } from '@agentkeeper/sdk'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Search } from '@/components/icons/app-icons'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  Sheet,
  SheetContent,
} from '@/components/ui/sheet'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { usePluginPlacement } from '@/composables/usePluginPlacement'
import PluginSettingsCopyDialog from './PluginSettingsCopyDialog.vue'
import PluginSettingsForm from './PluginSettingsForm.vue'
import PluginSetupNotice from './PluginSetupNotice.vue'

const props = defineProps<{ runtimeId: RuntimeId }>()

const queryClient = useQueryClient()
const router = useRouter()
const runtimes = useRuntimesStore()
const { runtime, isRemote, describePlacement, runtimeNotice } = usePluginPlacement(() => props.runtimeId)
const developerMode = ref(false)
const changingDeveloperMode = ref(false)
const searchQuery = ref('')

void window.agentkeeper.plugins.getDeveloperMode().then(value => { developerMode.value = value })

async function setDeveloperMode(enabled: boolean) {
  changingDeveloperMode.value = true
  try {
    developerMode.value = await window.agentkeeper.plugins.setDeveloperMode(enabled)
    invalidate()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  } finally {
    changingDeveloperMode.value = false
  }
}

// ── Queries ──────────────────────────────────────────────────────────────────

const { data: plugins, isLoading } = useQuery({
  queryKey: queryKeys.plugins.list(props.runtimeId),
  queryFn: () => window.agentkeeper.plugins.list(props.runtimeId),
  staleTime: 0,
})

const { data: pendingUpdatesRaw } = useQuery({
  queryKey: queryKeys.plugins.updates(props.runtimeId),
  queryFn: () => window.agentkeeper.plugins.checkUpdates(props.runtimeId),
  staleTime: 5 * 60 * 1000,
})

const pendingUpdates = computed<Map<string, UpdateAvailable>>(() => {
  const map = new Map<string, UpdateAvailable>()
  for (const u of pendingUpdatesRaw.value ?? []) {
    map.set(u.pluginId, u)
  }
  return map
})

function invalidate() {
  void invalidatePlugins(queryClient)
}

// ── Mutations ─────────────────────────────────────────────────────────────────

const mutationError = ref<string | null>(null)

function onMutationError(err: unknown) {
  mutationError.value = err instanceof Error ? err.message : String(err)
}

const { mutate: doEnable }    = useMutation({ mutationFn: (id: string) => window.agentkeeper.plugins.enable(props.runtimeId, id),    onSuccess: invalidate, onError: onMutationError })
const { mutate: doDisable }   = useMutation({ mutationFn: (id: string) => window.agentkeeper.plugins.disable(props.runtimeId, id),   onSuccess: invalidate, onError: onMutationError })
const { mutate: doUninstall } = useMutation({ mutationFn: (id: string) => window.agentkeeper.plugins.uninstall(props.runtimeId, id), onSuccess: invalidate, onError: onMutationError })
const { mutate: doUpdate }    = useMutation({
  mutationFn: (id: string) => window.agentkeeper.plugins.update(props.runtimeId, id),
  onSuccess: (result) => {
    invalidate()
    if (result.actionRequired) {
      toast.warning(t('plugins.toast.updatedAndDisabled'), { description: t('plugins.toast.updatedAndDisabledHint') })
    }
  },
  onError: onMutationError,
})
const { mutate: doApprovePermissions } = useMutation({
  mutationFn: (id: string) => window.agentkeeper.plugins.approvePermissions(props.runtimeId, id),
  onSuccess: () => {
    reviewPermissionsPlugin.value = null
    toast.success(t('plugins.toast.permissionsApproved'))
    invalidate()
  },
  onError: onMutationError,
})

// ── Enable / Disable toggle ───────────────────────────────────────────────────

// Local switch state — one boolean per plugin id, writable by the Switch v-model.
// Initialised from query data for newly appearing plugins; existing entries are
// left alone so a user-initiated toggle isn't clobbered by the next refetch.
const localEnabled = reactive<Record<string, boolean>>({})
const awaitingInstall = new Set<string>()

watch(plugins, (list) => {
  const liveIds = new Set(list?.map(p => p.id) ?? [])
  for (const p of list ?? []) {
    const installed = !notInstalled(p)
    const justInstalled = installed && awaitingInstall.delete(p.id)
    if (!installed) awaitingInstall.add(p.id)
    if (!(p.id in localEnabled) || p.actionRequired || !installed || justInstalled) localEnabled[p.id] = p.enabled
  }
  for (const id of Object.keys(localEnabled)) {
    if (!liveIds.has(id)) delete localEnabled[id]
  }
}, { immediate: true })

// Drive mutations whenever a switch is flipped.
watch(() => ({ ...localEnabled }), (cur, prev) => {
  for (const [id, enabled] of Object.entries(cur)) {
    // A change that came from the list itself needs no request.
    if (id in prev && enabled !== prev[id] && enabled !== plugins.value?.find(p => p.id === id)?.enabled) {
      enabled ? doEnable(id) : doDisable(id)
    }
  }
})

// ── Install ───────────────────────────────────────────────────────────────────

// ── Install dialog ────────────────────────────────────────────────────────────

type InstallStep = 'input' | 'review'

const installDialogOpen = ref(false)
const installStep = ref<InstallStep>('input')
const installUrl = ref('')
const preparing = ref(false)
const installing = ref(false)
const installError = ref<string | null>(null)
const pendingManifest = ref<PluginManifest | null>(null)
const installToken = ref<string | null>(null)

const canContinue = computed(() =>
  !preparing.value && !installing.value && installUrl.value.trim().length > 0,
)


function resetInstallDialog() {
  installStep.value = 'input'
  installUrl.value = ''
  installError.value = null
  pendingManifest.value = null
  if (installToken.value) {
    void window.agentkeeper.plugins.cancelAkpInstall(installToken.value)
    installToken.value = null
  }
}

function openInstallDialog() {
  resetInstallDialog()
  installDialogOpen.value = true
}

// Cancel any pending token when dialog is closed externally (Escape / backdrop)
watch(installDialogOpen, (open) => { if (!open) resetInstallDialog() })

async function browseForFile() {
  preparing.value = true
  installError.value = null
  try {
    const filePath = await window.agentkeeper.plugins.pickAkpFile()
    if (!filePath) return
    const result = await window.agentkeeper.plugins.prepareAkpInstall(props.runtimeId, { filePath })
    pendingManifest.value = result.manifest
    installToken.value = result.token
    installStep.value = 'review'
  } catch (e) {
    installError.value = e instanceof Error ? e.message : String(e)
  } finally {
    preparing.value = false
  }
}

async function installOnRuntime(plugin: PluginRecord) {
  mutationError.value = null
  try {
    const result = await window.agentkeeper.plugins.prepareRuntimeInstall(props.runtimeId, plugin.id)
    resetInstallDialog()
    pendingManifest.value = result.manifest
    installToken.value = result.token
    installStep.value = 'review'
    installDialogOpen.value = true
  } catch (error) {
    onMutationError(error)
  }
}

async function prepareFromUrl() {
  if (!canContinue.value) return
  preparing.value = true
  installError.value = null
  try {
    const result = await window.agentkeeper.plugins.prepareAkpInstall(props.runtimeId, { manifestUrl: installUrl.value.trim() })
    pendingManifest.value = result.manifest
    installToken.value = result.token
    installStep.value = 'review'
  } catch (e) {
    installError.value = e instanceof Error ? e.message : String(e)
  } finally {
    preparing.value = false
  }
}

async function confirmInstall() {
  if (!installToken.value) return
  installing.value = true
  installError.value = null
  try {
    const installed = pendingManifest.value
    await window.agentkeeper.plugins.confirmAkpInstall(installToken.value)
    installToken.value = null
    installDialogOpen.value = false
    invalidate()
    if (installed && isRemote.value) void offerSettings(installed, false)
  } catch (e) {
    installError.value = e instanceof Error ? e.message : String(e)
  } finally {
    installing.value = false
  }
}

function denyInstall() {
  if (installToken.value) {
    void window.agentkeeper.plugins.cancelAkpInstall(installToken.value)
    installToken.value = null
  }
  pendingManifest.value = null
  installStep.value = 'input'
  installError.value = null
}

async function loadDev() {
  installing.value = true
  installError.value = null
  try {
    const prepared = await window.agentkeeper.plugins.loadDev()
    if (!prepared) return
    pendingManifest.value = prepared.manifest
    installToken.value = prepared.token
    installStep.value = 'review'
    installDialogOpen.value = true
  } catch (e) {
    installError.value = e instanceof Error ? e.message : String(e)
  } finally {
    installing.value = false
  }
}

// ── Uninstall confirmation ────────────────────────────────────────────────────

const confirmUninstallId = ref<string | null>(null)
const confirmUninstallName = ref('')
const uninstallsFromRuntime = ref(false)

function promptUninstall(plugin: PluginRecord) {
  confirmUninstallId.value = plugin.id
  confirmUninstallName.value = plugin.name
  uninstallsFromRuntime.value = isRemote.value && (plugin.runtimeState === 'installed' || plugin.runtimeState === 'older')
}

function confirmUninstall() {
  if (confirmUninstallId.value) {
    doUninstall(confirmUninstallId.value)
  }
  confirmUninstallId.value = null
}

// ── Update confirmation ───────────────────────────────────────────────────────

const confirmUpdateId = ref<string | null>(null)
const confirmUpdateInfo = computed<UpdateAvailable | null>(() =>
  confirmUpdateId.value ? (pendingUpdates.value.get(confirmUpdateId.value) ?? null) : null,
)

function promptUpdate(plugin: PluginRecord) {
  confirmUpdateId.value = plugin.id
}

function confirmUpdate() {
  if (confirmUpdateId.value) {
    doUpdate(confirmUpdateId.value)
  }
  confirmUpdateId.value = null
}

const reviewPermissionsPlugin = ref<PluginRecord | null>(null)

const addedAuthority = computed(() => {
  const plugin = reviewPermissionsPlugin.value
  if (!plugin) return { permissions: [], networkHosts: [], environmentVariables: [] }
  return {
    permissions: plugin.manifest.permissions.filter(value => !plugin.grantedAuthority.permissions.includes(value)),
    networkHosts: (plugin.manifest.network?.hosts ?? []).filter(value => !plugin.grantedAuthority.networkHosts.includes(value)),
    environmentVariables: (plugin.manifest.environment?.variables ?? []).filter(value => !plugin.grantedAuthority.environmentVariables.includes(value)),
  }
})

/** Listed only so it can be installed on this machine's runtime; there is nothing to switch on yet. */
function notInstalled(plugin: PluginRecord): boolean {
  return plugin.placement === 'runtime' && plugin.runtimeState !== 'installed' && plugin.runtimeState !== 'older'
}

// ── Settings ──────────────────────────────────────────────────────────────────

const settingsPluginId = ref<string | null>(null)
const settingsPlugin = computed(() => plugins.value?.find(({ id }) => id === settingsPluginId.value) ?? null)
const settingsOffer = ref<{ id: string; name: string; offer: PluginSettingsOffer } | null>(null)

const machineOf = (plugin: PluginRecord) => runtimes.labelOf(pluginMachine(plugin, props.runtimeId))
const canCopySettings = (plugin: PluginRecord) => isRemote.value && plugin.placement !== 'client' && Boolean(plugin.setup && plugin.manifest.settings_schema)
const hasSettings = (plugin: PluginRecord) => Boolean(plugin.setup && (plugin.manifest.settings_schema || pluginSettingsPage(plugin, props.runtimeId)))

function openSettings(plugin: PluginRecord) {
  const page = pluginSettingsPage(plugin, props.runtimeId)
  if (page && (!plugin.manifest.settings_schema || plugin.setup?.signInFailed)) void router.push(page)
  else settingsPluginId.value = plugin.id
}

/** Right after an install, silence means there was nothing to say; a click deserves an answer. */
async function offerSettings(plugin: { id: string; name: string }, asked: boolean) {
  try {
    const offer = await window.agentkeeper.plugins.getSettingsOffer(props.runtimeId, plugin.id)
    if (asked || offer.copy.length || offer.leftOut.length) settingsOffer.value = { id: plugin.id, name: plugin.name, offer }
  } catch (error) {
    toast.error(t('plugins.copySettings.failed'), { description: error instanceof Error ? error.message : String(error) })
  }
}

// ── Computed counts ───────────────────────────────────────────────────────────

const installedCount = computed(() => plugins.value?.length ?? 0)
const activeCount = computed(() => plugins.value?.filter(p => p.status === 'active').length ?? 0)
const filteredPlugins = computed(() => {
  const query = searchQuery.value.trim().toLocaleLowerCase()
  if (!query) return plugins.value

  return plugins.value?.filter(plugin => [
    plugin.name,
    plugin.id,
    plugin.manifest.description,
  ].some(value => value?.toLocaleLowerCase().includes(query)))
})

// ── Helpers ───────────────────────────────────────────────────────────────────

const sourceBadgeClass: Record<string, string> = {
  bundled: 'bg-info/20 text-info',
  local:   'bg-success/20 text-success',
  dev:     'bg-warning/20 text-warning',
}

const statusBadgeClass: Record<string, string> = {
  active:    'bg-success/15 text-success',
  inactive:  'bg-muted text-muted-foreground',
  unhealthy: 'bg-destructive/15 text-destructive',
}

const AVATAR_COLORS: string[] = ['#3b82f6', '#1e293b', '#7c3aed', '#0d9488', '#ea580c', '#16a34a', '#dc2626']

function pluginAvatarColor(id: string): string {
  let hash = 0
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) & 0xffffffff
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length]!
}

function pluginInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map(w => w[0]?.toUpperCase() ?? '')
    .join('')
}

function openExternal(url: string) {
  window.open(url, '_blank')
}
</script>

<template>
  <div class="h-full flex flex-col overflow-hidden">
    <!-- Chrome-inspired extensions header -->
    <header class="shrink-0 border-b border-border bg-background px-4 py-4 sm:px-6">
      <div class="flex flex-wrap items-center gap-3 sm:flex-nowrap sm:gap-5">
        <div class="min-w-fit">
          <h1 class="text-lg font-semibold">{{ t('plugins.list.title') }}</h1>
          <p class="text-xs text-muted-foreground">{{ t('plugins.list.installedCount', { count: formatters.number(installedCount) }, installedCount) }} · {{ t('plugins.list.activeCount', { count: formatters.number(activeCount) }, activeCount) }}</p>
        </div>

        <label class="relative order-3 w-full sm:order-none sm:mx-auto sm:max-w-xl">
          <span class="sr-only">{{ t('plugins.list.search') }}</span>
          <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            v-model="searchQuery"
            type="search"
            :placeholder="t('plugins.list.search')"
            class="h-10 w-full rounded-full border border-transparent bg-muted/60 pl-10 pr-4 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-ring focus:bg-background focus:ring-1 focus:ring-ring"
          />
        </label>

        <div class="ml-auto flex min-w-fit items-center gap-2">
          <span class="text-sm font-medium">{{ t('plugins.list.developerMode') }}</span>
          <Switch :model-value="developerMode" :disabled="changingDeveloperMode" @update:model-value="setDeveloperMode" />
        </div>
      </div>

      <div class="mt-4 flex flex-wrap items-center gap-2">
        <Button v-if="developerMode" size="sm" variant="outline" class="rounded-full" @click="loadDev">{{ t('plugins.list.loadUnpacked') }}</Button>
        <Button size="sm" variant="outline" class="rounded-full" @click="openInstallDialog">{{ t('plugins.list.installFromAkp') }}</Button>
        <span v-if="mutationError" class="text-xs text-destructive">{{ mutationError }}</span>
      </div>
    </header>

    <!-- Install dialog -->
    <Dialog v-model:open="installDialogOpen">
      <DialogContent class="max-w-[600px]">

        <!-- Step 1: input -->
        <template v-if="installStep === 'input'">
          <DialogHeader>
            <DialogTitle>{{ t('plugins.list.installFromAkp') }}</DialogTitle>
            <DialogDescription>
              <i18n-t keypath="plugins.installDialog.description" scope="global">
                <template #extension><code class="font-mono text-foreground">.akp</code></template>
              </i18n-t>
            </DialogDescription>
          </DialogHeader>

          <div class="flex items-center gap-2">
            <input
              v-model="installUrl"
              type="url"
              placeholder="https://example.com/my-plugin/update-manifest.json"
              class="flex-1 h-9 rounded-md border border-input bg-background px-3 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
              :disabled="preparing"
              @keydown.enter="prepareFromUrl"
            />
            <Button size="sm" variant="outline" :disabled="preparing" @click="browseForFile">
              {{ t('plugins.installDialog.browse') }}
            </Button>
          </div>

          <p v-if="installError" class="text-xs text-destructive -mt-2">{{ installError }}</p>

          <div v-if="installUrl.trim()" class="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2.5 text-xs text-warning">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-3.5 mt-px shrink-0">
              <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>
              <path d="M12 9v4M12 17h.01"/>
            </svg>
            {{ t('plugins.installDialog.trustWarning') }}
          </div>

          <DialogFooter>
            <Button variant="outline" :disabled="preparing" @click="installDialogOpen = false">{{ t('common.action.cancel') }}</Button>
            <Button :disabled="!canContinue" @click="prepareFromUrl">
              {{ preparing ? t('common.state.loading') : t('plugins.installDialog.continue') }}
            </Button>
          </DialogFooter>
        </template>

        <!-- Step 2: permission review -->
        <template v-else-if="installStep === 'review' && pendingManifest">
          <DialogHeader>
            <DialogTitle class="flex items-baseline gap-2">
              {{ pendingManifest.name }}
              <span class="font-mono text-sm font-normal text-muted-foreground">{{ t('plugins.version', { version: pendingManifest.version }) }}</span>
            </DialogTitle>
            <DialogDescription v-if="pendingManifest.description">
              {{ pendingManifest.description }}
            </DialogDescription>
          </DialogHeader>

          <div class="space-y-4">
            <p class="text-sm">{{ describePlacement(pendingManifest) }}</p>
            <div v-if="pendingManifest.permissions.length === 0" class="text-sm text-muted-foreground italic">
              {{ t('plugins.installDialog.noPermissions') }}
            </div>
            <template v-else>
              <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">{{ t('plugins.installDialog.permissionsRequested') }}</p>
              <ul class="space-y-2">
                <li
                  v-for="perm in pendingManifest.permissions"
                  :key="perm"
                  class="flex items-start gap-2.5 text-sm"
                >
                  <span class="text-warning mt-px shrink-0">⚠</span>
                  <span>{{ permissionLabel(perm) }}</span>
                </li>
              </ul>
            </template>

            <div v-if="pendingManifest.network?.hosts?.length">
              <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-2">{{ t('plugins.installDialog.networkAccess') }}</p>
              <div class="flex flex-wrap gap-1.5">
                <span
                  v-for="host in pendingManifest.network.hosts"
                  :key="host"
                  class="font-mono text-xs bg-muted/50 rounded px-2 py-0.5"
                >{{ host }}</span>
              </div>
            </div>
          </div>

          <p v-if="installError" class="text-xs text-destructive">{{ installError }}</p>

          <DialogFooter>
            <Button variant="outline" :disabled="installing" @click="denyInstall">{{ t('plugins.installDialog.deny') }}</Button>
            <Button :disabled="installing" @click="confirmInstall">
              {{ installing ? t('plugins.installDialog.installing') : t('common.action.install') }}
            </Button>
          </DialogFooter>
        </template>

      </DialogContent>
    </Dialog>

    <div class="flex-1 overflow-y-auto min-h-0">
      <div class="max-w-[700px] mx-auto px-6 py-4">
      <section v-if="developerMode" class="mb-4 rounded-md border border-warning/30 bg-warning/10 p-3 text-xs text-warning">
          {{ t('plugins.list.developerModeWarning') }}
          <ul v-if="plugins?.some(plugin => plugin.source === 'dev' && plugin.enabled && plugin.devPath)" class="mt-2 space-y-1 font-mono">
            <li v-for="plugin in plugins.filter(item => item.source === 'dev' && item.enabled && item.devPath)" :key="plugin.id">{{ plugin.name }} — {{ plugin.devPath }}</li>
          </ul>
          <p v-else class="mt-2">{{ t('plugins.list.noUnpacked') }}</p>
      </section>
      <div v-if="isLoading" class="text-sm text-muted-foreground animate-pulse">
        {{ t('plugins.list.loading') }}
      </div>

      <div
        v-else-if="!plugins || plugins.length === 0"
        class="text-sm text-muted-foreground"
      >
        <i18n-t keypath="plugins.list.empty" scope="global">
          <template #install><strong>{{ t('plugins.list.installFromAkp') }}</strong></template>
          <template #unpacked><strong>{{ t('plugins.list.loadUnpacked') }}</strong></template>
        </i18n-t>
      </div>

      <div
        v-else-if="filteredPlugins?.length === 0 && searchQuery.trim()"
        class="text-sm text-muted-foreground"
      >
        {{ t('plugins.list.noMatch', { query: searchQuery.trim() }) }}
      </div>

      <ul v-else class="divide-y divide-border/50">
        <li
          v-for="plugin in filteredPlugins"
          :key="plugin.id"
          class="py-4 flex items-start gap-4"
        >
          <!-- Avatar -->
          <div
            class="shrink-0 size-10 rounded-lg overflow-hidden flex items-center justify-center"
            :style="plugin.manifest.icon ? {} : { backgroundColor: pluginAvatarColor(plugin.id) }"
          >
            <img
              v-if="plugin.manifest.icon"
              :src="plugin.manifest.icon"
              :alt="plugin.name"
              class="size-10 object-cover"
            />
            <span v-else class="text-white text-sm font-bold leading-none select-none">
              {{ pluginInitials(plugin.name) }}
            </span>
          </div>

          <!-- Info -->
          <div class="flex-1 min-w-0 space-y-1">
            <!-- Row 1: name + version + source badge + status badge + update badge -->
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-sm font-semibold">{{ plugin.name }}</span>
              <span class="text-[11px] font-mono text-muted-foreground">{{ t('plugins.version', { version: plugin.version }) }}</span>
              <span
                class="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                :class="sourceBadgeClass[plugin.source] ?? 'bg-muted text-muted-foreground'"
              >{{ t(`plugins.source.${plugin.source}`) }}</span>
              <span
                class="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                :class="statusBadgeClass[plugin.status] ?? 'bg-muted text-muted-foreground'"
                :title="plugin.status === 'unhealthy' ? (plugin.unhealthyReason ?? t(`plugins.status.${plugin.status}`)) : t(`plugins.status.${plugin.status}`)"
              >{{ t(`plugins.status.${plugin.status}`) }}</span>
              <button
                v-if="plugin.actionRequired"
                class="text-[10px] px-1.5 py-0.5 rounded-full bg-warning/20 text-warning hover:bg-warning/30 transition-colors"
                @click="reviewPermissionsPlugin = plugin"
              >{{ t('plugins.list.actionRequired') }}</button>
              <button
                v-if="pendingUpdates.has(plugin.id)"
                class="text-[10px] px-1.5 py-0.5 rounded-full bg-warning/20 text-warning hover:bg-warning/30 transition-colors"
                @click="promptUpdate(plugin)"
              >
                {{ t('plugins.list.updateAvailable') }}
              </button>
            </div>

            <!-- Row 2: description -->
            <p v-if="plugin.manifest.description" class="text-sm text-muted-foreground truncate">
              {{ plugin.manifest.description }}
            </p>

            <p v-if="isRemote" class="text-xs text-muted-foreground">{{ describePlacement(plugin.manifest) }}</p>
            <div v-if="runtimeNotice(plugin)" class="flex flex-wrap items-center gap-2 text-xs text-warning">
              <span>{{ runtimeNotice(plugin) }}</span>
              <Button
                v-if="plugin.runtimeState === 'missing' || plugin.runtimeState === 'older'"
                size="sm"
                variant="outline"
                class="h-6 px-2 text-xs text-foreground"
                @click="installOnRuntime(plugin)"
              >
                {{ plugin.runtimeState === 'missing'
                  ? t('plugins.runtime.install', { runtime })
                  : t('plugins.runtime.update', { runtime, version: t('plugins.version', { version: plugin.availableVersion ?? '' }) }) }}
              </Button>
            </div>

            <PluginSetupNotice :plugin="plugin" :machine="machineOf(plugin)" :can-copy="canCopySettings(plugin)" @settings="openSettings(plugin)" @copy="offerSettings(plugin, true)" />

            <!-- Row 3: permissions -->
            <div v-if="plugin.manifest.permissions?.length" class="flex items-center gap-1.5 flex-wrap">
              <span class="text-xs text-muted-foreground">{{ t('plugins.list.permissions') }}</span>
              <span
                v-for="perm in plugin.manifest.permissions"
                :key="perm"
                class="text-[11px] font-mono px-1.5 py-0.5 rounded border border-border bg-muted/30"
              >{{ perm }}</span>
            </div>
          </div>

          <!-- Controls -->
          <div class="shrink-0 flex items-center gap-2">
            <!-- Enable/disable switch -->
            <Switch
              v-model="localEnabled[plugin.id]"
              class="data-[state=checked]:bg-warning"
              :disabled="plugin.actionRequired || notInstalled(plugin)"
            />

            <!-- More actions dropdown -->
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <Button variant="ghost" size="icon" class="size-8 text-muted-foreground">
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="size-4">
                    <circle cx="12" cy="5" r="1.5"/>
                    <circle cx="12" cy="12" r="1.5"/>
                    <circle cx="12" cy="19" r="1.5"/>
                  </svg>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" class="w-60">
                <DropdownMenuItem
                  v-if="plugin.manifest.homepage_url"
                  @click="plugin.manifest.homepage_url && openExternal(plugin.manifest.homepage_url)"
                >
                  {{ t('plugins.list.viewOnGithub') }}
                </DropdownMenuItem>
                <DropdownMenuItem
                  v-if="hasSettings(plugin)"
                  @click="openSettings(plugin)"
                >
                  {{ t('plugins.list.settings') }}
                </DropdownMenuItem>
                <DropdownMenuItem v-if="canCopySettings(plugin)" @click="offerSettings(plugin, true)">
                  {{ t('plugins.setup.copy') }}
                </DropdownMenuItem>
                <DropdownMenuSeparator v-if="plugin.manifest.homepage_url || hasSettings(plugin)" />
                <DropdownMenuItem
                  v-if="!notInstalled(plugin)"
                  @click="plugin.actionRequired ? (reviewPermissionsPlugin = plugin) : (localEnabled[plugin.id] = !localEnabled[plugin.id])"
                >
                  {{ plugin.actionRequired ? t('plugins.list.reviewPermissions') : (localEnabled[plugin.id] ? t('plugins.list.disable') : t('plugins.list.enable')) }}
                </DropdownMenuItem>
                <template v-if="plugin.source !== 'bundled'">
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    class="text-destructive focus:text-destructive"
                    @click="promptUninstall(plugin)"
                  >
                    {{ t('plugins.list.removeEllipsis') }}
                  </DropdownMenuItem>
                </template>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </li>
      </ul>
      </div><!-- /max-w inner -->
    </div>

    <!-- Uninstall confirmation -->
    <AlertDialog :open="confirmUninstallId !== null" @update:open="(v) => { if (!v) confirmUninstallId = null }">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{{ t('plugins.remove.title') }}</AlertDialogTitle>
          <AlertDialogDescription>
            <i18n-t :keypath="uninstallsFromRuntime ? 'plugins.remove.descriptionRuntime' : 'plugins.remove.description'" scope="global">
              <template #runtime>{{ runtime }}</template>
              <template #plugin><strong>{{ confirmUninstallName }}</strong></template>
            </i18n-t>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel @click="confirmUninstallId = null">{{ t('common.action.cancel') }}</AlertDialogCancel>
          <AlertDialogAction class="bg-destructive text-destructive-foreground hover:bg-destructive/90" @click="confirmUninstall">
            {{ t('plugins.remove.confirm') }}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <!-- Update confirmation -->
    <AlertDialog :open="confirmUpdateId !== null" @update:open="(v) => { if (!v) confirmUpdateId = null }">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{{ t('plugins.update.title') }}</AlertDialogTitle>
          <AlertDialogDescription>
            <template v-if="confirmUpdateInfo">
              <i18n-t keypath="plugins.update.description" scope="global">
                <template #from><strong>{{ t('plugins.version', { version: confirmUpdateInfo.currentVersion }) }}</strong></template>
                <template #to><strong>{{ t('plugins.version', { version: confirmUpdateInfo.availableVersion }) }}</strong></template>
              </i18n-t>
              <div v-if="confirmUpdateInfo.releaseNotes" class="mt-2 text-xs bg-muted/40 rounded p-2 font-mono whitespace-pre-wrap">
                {{ confirmUpdateInfo.releaseNotes }}
              </div>
            </template>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel @click="confirmUpdateId = null">{{ t('common.action.cancel') }}</AlertDialogCancel>
          <AlertDialogAction @click="confirmUpdate">{{ t('plugins.update.confirm') }}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <!-- Permission changes installed by an update require explicit approval. -->
    <AlertDialog
      :open="reviewPermissionsPlugin !== null"
      @update:open="(open) => { if (!open) reviewPermissionsPlugin = null }"
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{{ t('plugins.review.title') }}</AlertDialogTitle>
          <AlertDialogDescription>
            <template v-if="reviewPermissionsPlugin">
              <i18n-t keypath="plugins.review.description" scope="global">
                <template #plugin><strong>{{ reviewPermissionsPlugin.name }}</strong></template>
              </i18n-t>
            </template>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div class="space-y-3 text-sm">
          <div v-if="addedAuthority.permissions.length">
            <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-1">{{ t('plugins.review.newPermissions') }}</p>
            <ul class="space-y-1">
              <li v-for="permission in addedAuthority.permissions" :key="permission" class="flex gap-2">
                <span class="text-warning">⚠</span>
                <span>{{ permissionLabel(permission) }}</span>
              </li>
            </ul>
          </div>
          <div v-if="addedAuthority.networkHosts.length">
            <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-1">{{ t('plugins.review.newNetworkOrigins') }}</p>
            <code v-for="host in addedAuthority.networkHosts" :key="host" class="block text-xs">{{ host }}</code>
          </div>
          <div v-if="addedAuthority.environmentVariables.length">
            <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-1">{{ t('plugins.review.newEnvironmentVariables') }}</p>
            <code class="text-xs">{{ addedAuthority.environmentVariables.join(', ') }}</code>
          </div>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel @click="reviewPermissionsPlugin = null">{{ t('plugins.review.keepDisabled') }}</AlertDialogCancel>
          <AlertDialogAction
            v-if="reviewPermissionsPlugin"
            @click="doApprovePermissions(reviewPermissionsPlugin.id)"
          >{{ t('plugins.review.approveAndEnable') }}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <!-- Settings sheet -->
    <Sheet :open="settingsPlugin !== null" @update:open="(v) => { if (!v) settingsPluginId = null }">
      <SheetContent side="right" class="w-96 p-0 flex flex-col">
        <PluginSettingsForm
          :runtime-id="runtimeId"
          v-if="settingsPlugin"
          :plugin-id="settingsPlugin.id"
          :manifest="settingsPlugin.manifest"
          :machine="machineOf(settingsPlugin)"
          :setup="settingsPlugin.setup"
          @saved="invalidate"
          @close="settingsPluginId = null"
        />
      </SheetContent>
    </Sheet>

    <PluginSettingsCopyDialog
      v-if="settingsOffer"
      :runtime-id="runtimeId"
      :plugin-id="settingsOffer.id"
      :plugin-name="settingsOffer.name"
      :offer="settingsOffer.offer"
      @copied="settingsOffer = null; invalidate()"
      @close="settingsOffer = null"
    />
  </div>
</template>
