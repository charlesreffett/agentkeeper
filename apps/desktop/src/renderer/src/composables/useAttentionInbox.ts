import { usePullRequestAttention } from './usePullRequests'
import { useRightPanelStore } from '@/stores/rightPanel'
import { computed, shallowRef, watch } from 'vue'
import { useSessionStore } from '@/stores/sessions'
import { attentionCount, attentionItems, type AttentionItem } from '@/lib/attentionInbox'
import { useUnifiedSessions } from './useUnifiedSessions'
import { usePendingApprovals } from './useApprovals'
import { useWorkflowGates } from './useWorkflows'

const storageKey = 'agentkeeper.inbox.dismissed.v1'

function readDismissals(): Map<string, number> {
  try {
    const rows = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    return new Map(rows.filter((row: unknown) =>
      Array.isArray(row) && typeof row[0] === 'string' && Number.isFinite(row[1]),
    ))
  } catch {
    return new Map()
  }
}

const dismissed = shallowRef(readDismissals())

function rememberDismissal(id: string, at: number) {
  const next = new Map(dismissed.value)
  next.set(id, at)
  dismissed.value = next
  try {
    localStorage.setItem(storageKey, JSON.stringify([...next]))
  } catch {
    // Keep dismissals for the current window when storage is unavailable.
  }
}

/** Clears a usage limit or error for a session, or for one of its agents. */
export async function dismissSessionError(sessionId: string, agentLocalId = sessionId) {
  await window.agentkeeper.sessions.dismissError(agentLocalId)
  // The settled session would otherwise come straight back as ready for review.
  rememberDismissal('review:' + sessionId, Date.now())
}

export function useAttentionInbox() {
  const { unifiedSessions, open, invalidateAll } = useUnifiedSessions()
  const { pending, decide } = usePendingApprovals()
  const store = useSessionStore()
  const panel = useRightPanelStore()
  const pullRequests = usePullRequestAttention(unifiedSessions)
  const items = computed(() => attentionItems(
    unifiedSessions.value, pending.value, Object.values(store.usageLimitHolds), dismissed.value, pullRequests.value,
  ))

  function openItem(item: AttentionItem) {
    const session = unifiedSessions.value.find(s => s.localId === item.sessionId && s.source !== 'historical')
    if (session) {
      open(session)
      if (item.reason === 'pullRequest') panel.reveal('git', item.sessionId)
    }
  }

  async function dismiss(item: AttentionItem) {
    if (item.section !== 'attention') return rememberDismissal(item.id, item.updatedAt)
    await dismissSessionError(item.sessionId)
    // Sessions that are not open show their saved status.
    invalidateAll()
  }

  return { items, dismiss, openItem, decide }
}

/** Keeps the app icon's badge current. Runs for the whole window: settings pages have no Inbox button. */
export function useInboxBadge() {
  const { items } = useAttentionInbox()
  const { gates } = useWorkflowGates()
  watch(() => attentionCount(items.value, gates.value), (count) => {
    void window.agentkeeper.notifications.setBadge(count).catch(() => {})
  }, { immediate: true })
}
