import type { WorkItemRegistryFull, WorkItemRegistryImpl } from '../plugins'

type Caller = (op: keyof WorkItemRegistryFull, args: unknown[]) => Promise<unknown>

/**
 * What agents and sessions in the runtime see: providers running here first,
 * then those a connected desktop runs.
 */
export function runtimeWorkItemRegistry(local: WorkItemRegistryImpl, client: { available(): boolean; call: Caller }): WorkItemRegistryFull {
  const route = (op: keyof WorkItemRegistryFull) => (...args: unknown[]) => {
    const target = args[0]
    const source = typeof target === 'string' ? target : (target as { sourceId?: string } | undefined)?.sourceId
    return source !== undefined && local.has(source)
      ? (local[op] as (...values: unknown[]) => Promise<unknown>)(...args)
      : client.call(op, args)
  }
  return {
    register: (source) => local.register(source),
    unregister: (id) => local.unregister(id),
    async list(sourceId) {
      if (sourceId !== undefined) return route('list')(sourceId) as ReturnType<WorkItemRegistryFull['list']>
      const [here, there] = await Promise.all([
        local.list(),
        client.available() ? client.call('list', []) as ReturnType<WorkItemRegistryFull['list']> : [],
      ])
      // A plugin placed in both answers from here.
      return [...here, ...there.filter((item) => !local.has(item.source))]
    },
    get: route('get'),
    updateStatus: route('updateStatus'),
    getTransitions: route('getTransitions'),
    transition: route('transition'),
    addComment: route('addComment'),
    create: route('create'),
  } as WorkItemRegistryFull
}
