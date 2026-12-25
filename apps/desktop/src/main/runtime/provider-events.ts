import type { EventMap } from '@agentkeeper/sdk'
import { onPullRequestMerged, onWorkItemStatusChanged } from '../task-cleanup'
import { workflowDispatcher } from '../workflows/runtime'

export type ProviderEvent = 'pullRequest.merged' | 'workItem.statusChanged'

/** Events of plugins, wherever their backend runs, that make this runtime do something. */
export async function providerEvent(event: ProviderEvent, payload: unknown): Promise<void> {
  workflowDispatcher.enqueue({ event, payload })
  if (event === 'pullRequest.merged') await onPullRequestMerged(payload as EventMap['pullRequest.merged'])
  else if (event === 'workItem.statusChanged') await onWorkItemStatusChanged(payload as EventMap['workItem.statusChanged'])
}
