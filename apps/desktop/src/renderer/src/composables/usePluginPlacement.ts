import { computed } from 'vue'
import { pluginBackendPlacement, type PluginManifest } from '@agentkeeper/sdk'
import type { PluginRecord } from '@shared/ipc-contract'
import { t } from '@/i18n'
import { useRuntimeConnection } from './useRuntimeConnection'

/** Says where a plugin's backend runs, in terms of the machines the user knows. */
export function usePluginPlacement() {
  const { info, isRemote } = useRuntimeConnection()
  const runtime = computed(() => info.value?.label ?? '')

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
