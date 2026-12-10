import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { refDebounced } from '@vueuse/core'
import type { FileSearchResult } from '@shared/ipc-contract'
import { formatFileMention } from '@shared/file-mentions'
import { queryKeys } from '@/lib/queryKeys'

const SEARCH_LIMIT = 50
const DEBOUNCE_MS = 120

export interface MentionToken {
  /** Index of the `@`. */
  start: number
  /** Exclusive end of the token, which may extend past the caret. */
  end: number
  query: string
}

/** The `@token` the caret sits in, if any. `@` must start the text or follow
 *  whitespace so emails and decorators (`me@x.com`, `foo@bar`) stay plain text. */
export function mentionAt(text: string, caret: number): MentionToken | null {
  for (let start = caret - 1; start >= 0; start--) {
    if (text[start] !== '@' || text[start + 1] !== '"') continue
    if (start > 0 && !/\s/.test(text[start - 1]!)) continue
    let escaped = false
    let end = start + 2
    for (; end < text.length; end++) {
      const char = text[end]!
      if (escaped) {
        escaped = false
      } else if (char === '\\') {
        escaped = true
      } else if (char === '"') {
        end++
        break
      }
    }
    if (caret < start + 2 || caret > end) continue
    const queryEnd = text[end - 1] === '"' ? Math.min(caret, end - 1) : caret
    return { start, end, query: text.slice(start + 2, queryEnd) }
  }

  let start = caret
  while (start > 0 && !/\s/.test(text[start - 1]!)) start--
  // Caret before the `@` isn't inside the token.
  if (start === caret || text[start] !== '@') return null
  let end = caret
  while (end < text.length && !/\s/.test(text[end]!)) end++
  return { start, end, query: text.slice(start + 1, caret) }
}

export type FileMentionState = 'empty' | 'loading' | 'results' | 'none'

export function useFileMentions(
  text: Ref<string>,
  caret: Ref<number>,
  rootPath: Ref<string | null>,
  enabled: Ref<boolean>,
) {
  const selectedIndex = ref(0)
  // Esc dismisses the menu for the current token only; a new `@` reopens it.
  const dismissedStart = ref<number | null>(null)

  const token = computed(() => (enabled.value && rootPath.value ? mentionAt(text.value, caret.value) : null))

  watch(() => token.value?.start ?? null, (start) => {
    if (start !== dismissedStart.value) dismissedStart.value = null
  })

  const isOpen = computed(() => token.value !== null && token.value.start !== dismissedStart.value)

  const query = computed(() => (isOpen.value ? token.value!.query : ''))
  const debouncedQuery = refDebounced(query, DEBOUNCE_MS)

  const search = useQuery({
    queryKey: computed(() => queryKeys.files.search(rootPath.value ?? '', debouncedQuery.value)),
    queryFn: () => window.agentkeeper.fs.searchFiles(rootPath.value!, debouncedQuery.value, SEARCH_LIMIT),
    enabled: computed(() => enabled.value && isOpen.value && !!rootPath.value && debouncedQuery.value.trim().length > 0),
    staleTime: 10_000,
    // An unregistered root throws; retrying would hold Enter/Tab in 'loading'.
    retry: false,
    // Keep the previous list on screen while the next keystroke's search runs.
    placeholderData: (previous) => previous,
  })

  const results = computed<FileSearchResult[]>(() => (query.value.trim() ? search.data.value ?? [] : []))

  // Results on screen may belong to an earlier query (debounce window or
  // placeholderData); they stay visible but aren't pickable until current.
  const state = computed<FileMentionState>(() => {
    if (!query.value.trim()) return 'empty'
    if (query.value !== debouncedQuery.value || search.isPlaceholderData.value || search.isFetching.value) return 'loading'
    return results.value.length > 0 ? 'results' : 'none'
  })

  watch(results, () => { selectedIndex.value = 0 })

  function moveUp() {
    const n = results.value.length
    if (n === 0) return
    selectedIndex.value = selectedIndex.value <= 0 ? n - 1 : selectedIndex.value - 1
  }

  function moveDown() {
    const n = results.value.length
    if (n === 0) return
    selectedIndex.value = selectedIndex.value >= n - 1 ? 0 : selectedIndex.value + 1
  }

  function selected(): FileSearchResult | null {
    return state.value === 'results' ? results.value[selectedIndex.value] ?? null : null
  }

  function close() {
    dismissedStart.value = token.value?.start ?? null
  }

  function reopen() {
    dismissedStart.value = null
  }

  /** New composer text and caret position with the token replaced by `@path `. */
  function insertion(item: FileSearchResult): { text: string; caret: number } | null {
    const t = token.value
    if (!t) return null
    const before = text.value.slice(0, t.start)
    const after = text.value.slice(t.end)
    const mention = formatFileMention(item.path)
    const spacer = /^\s/.test(after) ? '' : ' '
    return { text: before + mention + spacer + after, caret: before.length + mention.length + 1 }
  }

  return { isOpen, state, results, selectedIndex, moveUp, moveDown, selected, close, reopen, insertion }
}
