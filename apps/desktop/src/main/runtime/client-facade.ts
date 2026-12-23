import { getActiveSessionsBySessionLocalId } from '../agent'
import { liveServerUrls as projectLiveServerUrls } from '../project-actions'
import { getHarnessDiagnostics, queryDatabase as runQuery } from '../remote/debug-runtime'
import { listRuntimes, publicSettings } from '../remote/service'
import { onPullRequestMerged, onWorkItemStatusChanged } from '../task-cleanup'
import type { EventMap } from '@agentkeeper/sdk'
import { runtimePaths } from './environment'
import { setRuntimeLocale } from './locale'

/** Buffered events of a session's live agents, replayed to a phone that subscribes. */
export function activeSessionEvents(sessionLocalId: string): Array<{ sessionLocalId: string; agentLocalId: string; events: unknown[] }> {
  return getActiveSessionsBySessionLocalId(sessionLocalId).map((session) => ({
    sessionLocalId: session.sessionLocalId,
    agentLocalId: session.agentLocalId,
    events: [...session.events],
  }))
}

export function liveServerUrls(): string[] {
  return projectLiveServerUrls()
}

export function harnessDiagnostics() {
  return getHarnessDiagnostics()
}

export function queryDatabase(sql: string, maxRows: number) {
  return runQuery(sql, maxRows)
}

export function runtimeState() {
  return {
    pid: process.pid,
    uptimeSeconds: Math.round(process.uptime()),
    userData: runtimePaths().userData,
    settings: publicSettings(),
    activeRuntimes: listRuntimes(),
  }
}

export function localeChanged(locale: string): void {
  setRuntimeLocale(locale)
}

/** Plugin events that drive runtime work; plugins themselves run in the desktop. */
export async function pluginEvent(event: 'pullRequest.merged' | 'workItem.statusChanged', payload: unknown): Promise<void> {
  if (event === 'pullRequest.merged') await onPullRequestMerged(payload as EventMap['pullRequest.merged'])
  else if (event === 'workItem.statusChanged') await onWorkItemStatusChanged(payload as EventMap['workItem.statusChanged'])
}
