import { liveServerUrls as projectLiveServerUrls } from '../project-actions'
import { onPullRequestMerged, onWorkItemStatusChanged } from '../task-cleanup'
import type { EventMap } from '@agentkeeper/sdk'
import { setRuntimeLocale } from './locale'

export function liveServerUrls(): string[] {
  return projectLiveServerUrls()
}

export function localeChanged(locale: string): void {
  setRuntimeLocale(locale)
}

/** Plugin events that drive runtime work; plugins themselves run in the desktop. */
export async function pluginEvent(event: 'pullRequest.merged' | 'workItem.statusChanged', payload: unknown): Promise<void> {
  if (event === 'pullRequest.merged') await onPullRequestMerged(payload as EventMap['pullRequest.merged'])
  else if (event === 'workItem.statusChanged') await onWorkItemStatusChanged(payload as EventMap['workItem.statusChanged'])
}
