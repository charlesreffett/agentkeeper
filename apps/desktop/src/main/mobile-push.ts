let target: ((sessionId: string, event: unknown) => void) | null = null

export function setMobileEventNotifier(fn: (sessionId: string, event: unknown) => void): void {
  target = fn
}

/** Sends an event to the companion clients watching one session. */
export function pushToMobile(sessionId: string, event: unknown): void {
  target?.(sessionId, event)
}

let sessionsTarget: (() => void) | null = null

export function setMobileSessionsNotifier(fn: () => void): void {
  sessionsTarget = fn
}

/** Tells companion clients to refetch the session list. */
export function notifyMobileSessionsChanged(): void {
  sessionsTarget?.()
}
