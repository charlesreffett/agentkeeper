export type PluginEmittedEvent =
  | { event: 'pullRequest.merged'; payload: { repo: string; number: number; headBranch: string; baseBranch: string; headSha: string } }
  | { event: 'workItem.statusChanged'; payload: { workItemId: string; statusCategory: 'todo' | 'in-progress' | 'done' } }
  | { event: 'plugin.healthy'; payload: { pluginId: string } }
  | { event: 'plugin.unhealthy'; payload: { pluginId: string; reason: string } }

export function normalizePluginEmittedEvent(
  pluginId: string,
  event: string,
  payload: unknown,
): PluginEmittedEvent {
  if (pluginId === 'github' && event === 'pullRequest.merged') {
    const p = payload as Record<string, unknown> | null
    if (p && typeof p.repo === 'string' && typeof p.number === 'number' && Number.isSafeInteger(p.number)
      && p.number > 0 && typeof p.headBranch === 'string' && typeof p.baseBranch === 'string'
      && p.repo.length < 300 && p.headBranch.length < 300 && p.baseBranch.length < 300
      && typeof p.headSha === 'string' && /^[0-9a-f]{40,64}$/i.test(p.headSha)) {
      return { event, payload: { repo: p.repo, number: p.number, headBranch: p.headBranch, baseBranch: p.baseBranch, headSha: p.headSha } }
    }
  }
  if (pluginId === 'jira' && event === 'workItem.statusChanged') {
    const p = payload as Record<string, unknown> | null
    if (p && typeof p.workItemId === 'string' && p.workItemId.length < 300
      && (p.statusCategory === 'todo' || p.statusCategory === 'in-progress' || p.statusCategory === 'done')) {
      return { event, payload: { workItemId: p.workItemId, statusCategory: p.statusCategory } }
    }
  }
  if (event === 'plugin.healthy') {
    return { event, payload: { pluginId } }
  }
  if (event === 'plugin.unhealthy') {
    const reason = typeof (payload as { reason?: unknown } | null)?.reason === 'string'
      ? (payload as { reason: string }).reason
      : 'Plugin reported an unhealthy state'
    return { event, payload: { pluginId, reason } }
  }
  throw new Error(`Plugin event cannot be emitted: ${event}`)
}

export function filterPluginSubscription(
  pluginId: string,
  event: string,
  payload: unknown,
): unknown | undefined {
  if (event !== 'settings.changed') {
    throw new Error(`Plugin event cannot be observed: ${event}`)
  }
  const scoped = payload as { pluginId?: unknown } | null
  return scoped?.pluginId === pluginId ? payload : undefined
}

