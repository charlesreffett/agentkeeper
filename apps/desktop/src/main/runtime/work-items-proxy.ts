import type { WorkItemRegistryFull } from '../plugins'

type Caller = (op: keyof WorkItemRegistryFull, args: unknown[]) => Promise<unknown>

/**
 * Work-item providers are plugins, and plugins run in the desktop. The
 * runtime reaches them through the client that offers `workItems`.
 */
export function workItemRegistryProxy(call: Caller): WorkItemRegistryFull {
  const forward = (op: keyof WorkItemRegistryFull) => (...args: unknown[]) => call(op, args)
  return {
    register: () => { throw new Error('Work-item sources register in the client') }, // i18n-ignore: programming error
    unregister: () => { throw new Error('Work-item sources register in the client') }, // i18n-ignore: programming error
    list: forward('list'),
    get: forward('get'),
    updateStatus: forward('updateStatus'),
    getTransitions: forward('getTransitions'),
    transition: forward('transition'),
    addComment: forward('addComment'),
    create: forward('create'),
  } as WorkItemRegistryFull
}
