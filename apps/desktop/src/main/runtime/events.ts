import type {
  ActionRun,
  AgencyScalingUpdate,
  ApprovalsChangedEvent,
  CleanupOffer,
  CleanupProgressEvent,
  HarnessModelSnapshot,
  HarnessUpdatesSnapshot,
  LiveSessionEvent,
  LiveSessionStats,
  LiveSessionStatusUpdate,
  ProjectActionNotice,
  QueuedMessagesUpdate,
  UsageLimitsEntry,
  UsageScanStatus,
} from '../../shared/ipc-contract'

import type { EnvironmentInfo } from '../../shared/environments'
import type { PluginUiMessage, RelayedPluginEvent } from '../../shared/plugin-messages'
import type { RuntimeSettingsState } from '../../shared/settings-ownership'

export interface RuntimeTopics {
  'session.created': { sessionLocalId: string }
  'session.deleted': { sessionLocalId: string }
  'session.event': LiveSessionEvent
  'session.status': LiveSessionStatusUpdate
  'session.stats': LiveSessionStats
  'session.queue': QueuedMessagesUpdate
  'agency.scaling': AgencyScalingUpdate
  'approvals.changed': ApprovalsChangedEvent
  'terminal.data': { id: string; data: string }
  'models.changed': HarnessModelSnapshot
  'projectActions.run': ActionRun
  'projectActions.notice': ProjectActionNotice
  'projectActions.output': { runId: string; chunk: string }
  'environments.changed': EnvironmentInfo[]
  'cleanup.offer': CleanupOffer
  // An offer the user should be told about outside the app, if the client can.
  'cleanup.attention': CleanupOffer
  'cleanup.progress': CleanupProgressEvent
  'harnessUpdates.state': HarnessUpdatesSnapshot
  'usage.limits': UsageLimitsEntry[]
  'usage.scan': UsageScanStatus
  'plans.updated': { projectPath: string; id: string }
  'plans.progress': { sessionLocalId: string; planId: string | null }
  'commands.changed': Record<string, never>
  /** Something about the listed projects changed that no client asked for. */
  'projects.changed': Record<string, never>
  // Consumed by the phone server in this process and never sent to clients.
  'mobile.push': { sessionId: string; event: unknown }
  'mobile.sessionsChanged': Record<string, never>
  // From plugin backends in this runtime. Live only: a client that was away asks for a replay.
  'plugin.ui': PluginUiMessage
  'plugin.event': { event: RelayedPluginEvent; payload: unknown }
  'settings.changed': RuntimeSettingsState & { keys: string[] }
}

export type RuntimeTopic = keyof RuntimeTopics

export type RuntimeEvent<K extends RuntimeTopic = RuntimeTopic> = {
  [T in K]: { seq: number; at: number; topic: T; payload: RuntimeTopics[T] }
}[K]

type Listener = (event: RuntimeEvent) => void

// seq is per runtime process and strictly increasing, so a reconnecting
// client can later ask for everything after the last seq it saw.
let lastSeq = 0
const listeners = new Set<Listener>()

export function emit<K extends RuntimeTopic>(topic: K, payload: RuntimeTopics[K]): number {
  const event = { seq: ++lastSeq, at: Date.now(), topic, payload } as RuntimeEvent
  for (const listener of listeners) {
    try {
      listener(event)
    } catch (error) {
      console.error(`[runtime-events] listener failed for ${topic}:`, error)
    }
  }
  return event.seq
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function currentSeq(): number {
  return lastSeq
}

/** Continues numbering after the last seq a previous runtime persisted. */
export function resumeSeq(seq: number): void {
  if (seq > lastSeq) lastSeq = seq
}

/** Topics that stay inside the runtime process. */
export const INTERNAL_TOPICS: ReadonlySet<RuntimeTopic> = new Set<RuntimeTopic>(['mobile.push', 'mobile.sessionsChanged'])

/** High-volume topics a client sees live but never replays. */
export const TRANSIENT_TOPICS: ReadonlySet<RuntimeTopic> = new Set<RuntimeTopic>(['terminal.data', 'plugin.ui', 'plugin.event'])
