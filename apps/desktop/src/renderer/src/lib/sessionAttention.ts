import type { UnifiedSession } from '@/composables/useUnifiedSessions'

export function sessionAttention(sessions: UnifiedSession[], approvals: Map<string, number>) {
  const urgent = sessions.filter(s => s.status === 'blocked' || s.awaitsAnswer || s.status === 'error' || (approvals.get(s.localId) ?? 0) > 0 || s.attentionRoles?.length)
  return { count: urgent.length, names: urgent.flatMap(s => s.attentionRoles?.length ? s.attentionRoles : [s.title]).join(', ') }
}
