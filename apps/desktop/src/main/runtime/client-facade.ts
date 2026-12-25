import { liveServerUrls as projectLiveServerUrls } from '../project-actions'
import { onPullRequestMerged, onWorkItemStatusChanged } from '../task-cleanup'
import type { EventMap } from '@agentkeeper/sdk'
import { setRuntimeLocale } from './locale'
import { pluginLocaleChanged } from './plugin-service'

export function liveServerUrls(): string[] {
  return projectLiveServerUrls()
}

export function localeChanged(locale: string, formatLocale?: string): void {
  setRuntimeLocale(locale, formatLocale)
  pluginLocaleChanged()
}

/** Events from plugins the desktop runs that drive runtime work. */
export async function pluginEvent(event: 'pullRequest.merged' | 'workItem.statusChanged', payload: unknown): Promise<void> {
  if (event === 'pullRequest.merged') await onPullRequestMerged(payload as EventMap['pullRequest.merged'])
  else if (event === 'workItem.statusChanged') await onWorkItemStatusChanged(payload as EventMap['workItem.statusChanged'])
}
