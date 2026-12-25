export interface PluginRegistryRow {
  id: string
  name: string
  version: string
  enabled: number
  manifest: string
  source: string
  installed_at: number
  dev_path: string | null
  granted_authority: string
  action_required: number
}

export type RegistryColumn = Exclude<keyof PluginRegistryRow, 'id'>
export type PluginRegistryPatch = Partial<Pick<PluginRegistryRow, RegistryColumn>>
export type PluginRegistryFilter = Partial<Pick<PluginRegistryRow, 'enabled' | 'action_required' | 'source'>>

type Awaitable<T> = T | Promise<T>

/** Plugin registry and storage: the runtime's database for plugins it runs, a file for those the desktop runs. */
export interface PluginStore {
  registryGet(id: string): Awaitable<PluginRegistryRow | undefined>
  registryList(filter?: PluginRegistryFilter): Awaitable<PluginRegistryRow[]>
  registryInsert(row: PluginRegistryRow): Awaitable<void>
  registryUpdate(id: string, patch: PluginRegistryPatch): Awaitable<void>
  registryDelete(id: string): Awaitable<void>
  clearDevPluginRegistry(): Awaitable<void>
  storageGet(pluginId: string, key: string): Awaitable<string | undefined>
  storageSet(pluginId: string, key: string, value: string): Awaitable<void>
  storageSetMany(pluginId: string, entries: Array<[string, string]>): Awaitable<void>
  storageDelete(pluginId: string, key: string): Awaitable<void>
  storageKeys(pluginId: string, limit?: number): Awaitable<string[]>
  storageEntries(pluginId: string): Awaitable<Array<{ key: string; value: string }>>
  storageClear(pluginId: string): Awaitable<void>
}
