import { usePullRequestAttention } from './usePullRequests'
import { useRightPanelStore } from '@/stores/rightPanel'
import { computed, shallowRef } from 'vue'
import { useSessionStore } from '@/stores/sessions'
import { attentionItems, type AttentionItem } from '@/lib/attentionInbox'
import { useUnifiedSessions } from './useUnifiedSessions'
import { usePendingApprovals } from './useApprovals'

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

export function dismissInboxItem(item: AttentionItem) {
  if (item.section === 'attention') return
  const next = new Map(dismissed.value)
  next.set(item.id, item.updatedAt)
  dismissed.value = next
  try {
    localStorage.setItem(storageKey, JSON.stringify([...next]))
  } catch {
    // Keep dismissals for the current window when storage is unavailable.
  }
}

export function useAttentionInbox() {
  const { unifiedSessions, open } = useUnifiedSessions()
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

  return { items, dismiss: dismissInboxItem, openItem, decide }
}
