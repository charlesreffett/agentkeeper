import { isRuntimeId, isRuntimeRef, rawOf, runtimeOf, type RuntimeId, type RuntimeRef } from './runtime-identity'

/** Why a session alerts its owner. Every client that sends alerts uses these names. */
export const NOTIFICATION_REASONS = ['finished', 'failed', 'question', 'approval', 'limit'] as const
export type NotificationReason = (typeof NOTIFICATION_REASONS)[number]

export function isNotificationReason(value: unknown): value is NotificationReason {
  return (NOTIFICATION_REASONS as readonly unknown[]).includes(value)
}

/** Everything but a routine completion waits for the owner. */
export function needsAttention(reason: NotificationReason): boolean {
  return reason !== 'finished'
}

/** Project paths are refs, so muting one leaves the same path on another machine alone. */
export interface NotificationMutes {
  projects: RuntimeRef[]
  runtimes: RuntimeId[]
}

export function normalizeMutes(value: unknown): NotificationMutes {
  const { projects, runtimes } = (value ?? {}) as Partial<Record<keyof NotificationMutes, unknown>>
  const unique = <T>(list: unknown, valid: (entry: unknown) => entry is T): T[] =>
    Array.isArray(list) ? [...new Set(list.filter(valid))] : []
  return {
    projects: unique(projects, (entry): entry is RuntimeRef => isRuntimeRef(entry) && rawOf(entry) !== ''),
    runtimes: unique(runtimes, isRuntimeId),
  }
}

export function isMuted(mutes: NotificationMutes, session: { localId: RuntimeRef; projectPath: RuntimeRef | null }): boolean {
  return mutes.runtimes.includes(runtimeOf(session.localId))
    || (!!session.projectPath && mutes.projects.includes(session.projectPath))
}

export function withMute<K extends keyof NotificationMutes>(mutes: NotificationMutes, kind: K, target: string, muted: boolean): NotificationMutes {
  const rest = mutes[kind].filter((entry) => entry !== target)
  return { ...mutes, [kind]: muted ? [...rest, target] : rest }
}
