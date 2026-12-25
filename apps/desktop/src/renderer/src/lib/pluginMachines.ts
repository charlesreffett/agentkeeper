import type { QueryClient } from '@tanstack/vue-query'
import type { PluginRecord } from '@shared/ipc-contract'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '@shared/runtime-identity'
import { queryKeys } from './queryKeys'

export type PluginLists = ReadonlyMap<RuntimeId, readonly PluginRecord[]>

export function pluginListQuery(runtimeId: RuntimeId) {
  return {
    queryKey: queryKeys.plugins.list(runtimeId),
    queryFn: () => window.agentkeeper.plugins.list(runtimeId),
    staleTime: 30_000,
  }
}

/** One change can show on every machine: the desktop's own plugins and its stored packages are in each list. */
export function invalidatePlugins(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ predicate: ({ queryKey }) => queryKey[1] === 'plugins' })
}

/** A server's list also names plugins that are not on it. */
function runsOn(runtimeId: RuntimeId, plugin: PluginRecord): boolean {
  return plugin.enabled && (runtimeId === LOCAL_RUNTIME_ID || (plugin.runtimeState !== undefined && plugin.runtimeState !== 'missing' && plugin.runtimeState !== 'unsupported'))
}

/** The machines that have the plugin switched on. One that only the desktop runs belongs to this computer. */
export function machinesOf(lists: PluginLists, pluginId: string): RuntimeId[] {
  return [...lists].filter(([runtimeId, plugins]) => plugins.some((plugin) => plugin.id === pluginId && runsOn(runtimeId, plugin))).map(([runtimeId]) => runtimeId)
}

/** Every switched-on plugin once, however many machines have it. This computer's copy speaks for the others. */
export function mergePlugins(lists: PluginLists): PluginRecord[] {
  const merged = new Map<string, PluginRecord>()
  const localFirst = [...lists].sort(([a], [b]) => Number(b === LOCAL_RUNTIME_ID) - Number(a === LOCAL_RUNTIME_ID))
  for (const [runtimeId, plugins] of localFirst) {
    for (const plugin of plugins) if (runsOn(runtimeId, plugin) && !merged.has(plugin.id)) merged.set(plugin.id, plugin)
  }
  return [...merged.values()]
}

/** `requested` comes from a link to one machine's data, so it stands even when the plugin is not there. */
export function choosePluginMachine(candidates: readonly RuntimeId[], requested: RuntimeId | null, remembered: RuntimeId | undefined): RuntimeId {
  if (requested) return requested
  return candidates.find((id) => id === remembered) ?? candidates.find((id) => id === LOCAL_RUNTIME_ID) ?? candidates[0] ?? LOCAL_RUNTIME_ID
}

export function pluginWorkItemPath(runtimeId: RuntimeId, sourceId: string, itemId: string): string {
  return `/plugin/${encodeURIComponent(sourceId)}/work-items/${encodeURIComponent(itemId)}?machine=${runtimeId}`
}
