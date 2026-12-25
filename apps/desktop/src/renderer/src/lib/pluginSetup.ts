import type { PluginRecord } from '@shared/ipc-contract'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '@shared/runtime-identity'

export interface PluginSetupGaps {
  /** Titles of required settings and secrets that have no value. */
  required: string[]
  /** Titles of secrets the plugin can work without. */
  optional: string[]
  signInFailed: boolean
}

type SetupFields = Pick<PluginRecord, 'manifest' | 'setup'>

/** Null when nothing is missing, or when this machine has no copy to set up. */
export function pluginSetupGaps({ manifest, setup }: SetupFields): PluginSetupGaps | null {
  if (!setup) return null
  const schema = manifest.settings_schema
  const title = (key: string) => schema?.properties[key]?.title ?? key
  const unset = Object.entries(setup.secrets).filter(([, set]) => !set).map(([key]) => key)
  const isRequired = (key: string) => schema?.required?.includes(key) ?? false
  const required = [...setup.missingSettings, ...unset.filter(isRequired)].map(title)
  const optional = unset.filter((key) => !isRequired(key)).map(title)
  // Without credentials signing in cannot work, so naming those is enough.
  const signInFailed = setup.signInFailed && required.length === 0
  return required.length || optional.length || signInFailed ? { required, optional, signInFailed } : null
}

/** The plugin's own settings page for one machine, which only a running plugin can show. */
export function pluginSettingsPage(plugin: Pick<PluginRecord, 'id' | 'enabled' | 'manifest'>, runtimeId: RuntimeId): string | null {
  const page = plugin.enabled ? plugin.manifest.contributes?.settings[0] : undefined
  const route = page && plugin.manifest.contributes?.routes.find(({ id }) => id === page.route)
  return route ? `/plugin/${encodeURIComponent(plugin.id)}/settings/${route.path}?machine=${runtimeId}` : null
}

/** The machine whose settings a list entry shows. A desktop plugin is on every machine's list but runs here. */
export function pluginMachine(plugin: Pick<PluginRecord, 'placement'>, runtimeId: RuntimeId): RuntimeId {
  return plugin.placement === 'client' ? LOCAL_RUNTIME_ID : runtimeId
}
