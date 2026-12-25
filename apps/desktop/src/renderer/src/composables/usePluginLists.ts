import { computed } from 'vue'
import { useQueries } from '@tanstack/vue-query'
import type { PluginRecord } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { mergePlugins, pluginListQuery } from '@/lib/pluginMachines'
import { useRuntimesStore } from '@/stores/runtimes'

/** The plugins of every machine, apart and as one list. */
export function usePluginLists() {
  const runtimes = useRuntimesStore()
  const ids = computed(() => runtimes.listed.map((runtime) => runtime.id))
  const results = useQueries({ queries: computed(() => ids.value.map(pluginListQuery)) })
  const lists = computed(() => {
    const known = new Map<RuntimeId, PluginRecord[]>()
    ids.value.forEach((id, index) => {
      const data = results.value[index]?.data
      if (data) known.set(id, data)
    })
    return known
  })
  const merged = computed(() => mergePlugins(lists.value))
  return { lists, merged }
}
