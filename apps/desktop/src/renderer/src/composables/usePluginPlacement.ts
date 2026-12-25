import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { pluginBackendPlacement, type PluginManifest } from '@agentkeeper/sdk'
import type { PluginRecord } from '@shared/ipc-contract'
import { t } from '@/i18n'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '@shared/runtime-identity'
import { useRuntimesStore } from '@/stores/runtimes'

/** Says where a plugin's backend runs, in terms of the machines the user knows. */
export function usePluginPlacement(runtimeId: MaybeRefOrGetter<RuntimeId>) {
  const runtimes = useRuntimesStore()
  const isRemote = computed(() => toValue(runtimeId) !== LOCAL_RUNTIME_ID)
  const runtime = computed(() => runtimes.labelOf(toValue(runtimeId)))

  function describePlacement(manifest: Pick<PluginManifest, 'backend_placement'>): string {
    const placement = pluginBackendPlacement(manifest)
    return isRemote.value ? t(`plugins.placement.${placement}`, { runtime: runtime.value }) : t('plugins.placement.client')
  }

  /** Null while the runtime has a current copy, or for a plugin that needs none. */
  function runtimeNotice(plugin: PluginRecord): string | null {
    const state = plugin.runtimeState
    return !state || state === 'installed' ? null : t(`plugins.runtime.${state}`, { runtime: runtime.value })
  }

  return { runtime, isRemote, describePlacement, runtimeNotice }
}
