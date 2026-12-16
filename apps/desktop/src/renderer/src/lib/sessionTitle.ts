import type { LiveSession } from '@/stores/sessions'

export function liveSessionTitle(session: Pick<LiveSession, 'workItem' | 'title' | 'agencyPrompt' | 'initialPrompt'>): string | null {
  return session.workItem?.title ?? session.title ?? session.agencyPrompt ?? (session.initialPrompt.trim() || null)
}
