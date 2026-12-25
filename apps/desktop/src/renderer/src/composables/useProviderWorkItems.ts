import type { PluginRecord, WorkItem, WorkItemReference } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { ref, toValue, watch, type MaybeRefOrGetter } from 'vue'

export type ProviderWorkItemState =
  | { status: 'loading' }
  | { status: 'available'; item: WorkItem }
  | { status: 'unavailable' }

export function workItemReferenceKey(reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>): string {
  return `${reference.sourceId}\u0000${reference.itemId}`
}

export async function refreshProviderWorkItems(
  references: readonly WorkItemReference[],
  listPlugins: () => Promise<PluginRecord[]>,
  getWorkItem: (reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>) => Promise<WorkItem | undefined>,
): Promise<Map<string, ProviderWorkItemState>> {
  const unique = new Map(references.map(reference => [workItemReferenceKey(reference), reference]))
  if (unique.size === 0) return new Map()

  let plugins: PluginRecord[]
  try {
    plugins = await listPlugins()
  } catch {
    return new Map([...unique.keys()].map(key => [key, { status: 'unavailable' }]))
  }

  const availableProviders = new Set(
    plugins.filter(plugin => plugin.enabled && plugin.status === 'active').map(plugin => plugin.id),
  )
  const entries: Array<[string, ProviderWorkItemState]> = await Promise.all([...unique.entries()].map(async ([key, reference]): Promise<[string, ProviderWorkItemState]> => {
    if (!availableProviders.has(reference.sourceId)) {
      return [key, { status: 'unavailable' }]
    }
    try {
      const item = await getWorkItem(reference)
      return [key, item ? { status: 'available', item } : { status: 'unavailable' }]
    } catch {
      return [key, { status: 'unavailable' }]
    }
  }))
  return new Map(entries)
}

/** A work item as a plan or session on one machine names it. */
export interface MachineWorkItem { runtimeId: RuntimeId; reference: WorkItemReference }

const machineKey = ({ runtimeId, reference }: MachineWorkItem) => `${runtimeId}\u0000${workItemReferenceKey(reference)}`

export function useProviderWorkItems(items: MaybeRefOrGetter<readonly MachineWorkItem[]>) {
  const states = ref(new Map<string, ProviderWorkItemState>())
  let generation = 0

  watch(
    () => toValue(items),
    async (next) => {
      const currentGeneration = ++generation
      states.value = new Map(next.map(item => [machineKey(item), { status: 'loading' } as ProviderWorkItemState]))
      // A slow machine must not hold up the others.
      await Promise.all([...new Set(next.map(item => item.runtimeId))].map(async (runtimeId) => {
        const here = next.filter(item => item.runtimeId === runtimeId)
        const refreshed = await refreshProviderWorkItems(
          here.map(item => item.reference),
          () => window.agentkeeper.plugins.list(runtimeId),
          reference => window.agentkeeper.workItems.get(runtimeId, reference),
        )
        if (currentGeneration !== generation) return
        for (const item of here) states.value.set(machineKey(item), refreshed.get(workItemReferenceKey(item.reference))!)
      }))
    },
    { immediate: true },
  )

  return {
    stateFor(runtimeId: RuntimeId, reference: WorkItemReference | null | undefined): ProviderWorkItemState | undefined {
      return reference ? states.value.get(machineKey({ runtimeId, reference })) : undefined
    },
  }
}
