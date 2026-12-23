import { emit } from './runtime/events'

/** Sends an event to the companion clients watching one session. */
export function pushToMobile(sessionId: string, event: unknown): void {
  emit('mobile.push', { sessionId, event })
}

export function notifyMobileSessionsChanged(): void {
  emit('mobile.sessionsChanged', {})
}
