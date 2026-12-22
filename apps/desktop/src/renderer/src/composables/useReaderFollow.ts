import { computed, nextTick, onScopeDispose, watch, type Ref } from 'vue'
import { useEventListener } from '@vueuse/core'
import type { VListHandle } from 'virtua/vue'
import type { TranscriptRenderItem } from '@shared/transcript-grouping'
import { reader, readerView } from '@/voice/player'
import { matchChunk, messageWords, wordsOf } from '@/voice/readerText'

const owners = new Map<symbol, Range>()
function paint() {
  if (owners.size) CSS.highlights.set('reader-chunk', new Highlight(...owners.values()))
  else CSS.highlights.delete('reader-chunk')
}

const NAVIGATION = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' ']) // i18n-ignore: key names

export function useReaderFollow(
  root: Ref<HTMLElement | null>,
  list: Ref<VListHandle | null>,
  items: Ref<TranscriptRenderItem[]>,
) {
  const owner = Symbol()
  const index = computed(() => {
    const uuid = reader.track?.source?.event
    if (!uuid || reader.status === 'idle') return -1
    return items.value.findIndex((item) => (item.type === 'event' ? item.event.uuid : item.turn.finalEvent?.uuid) === uuid)
  })
  const following = computed(() => readerView.follow && readerView.synced && index.value >= 0)

  function message() {
    const uuid = reader.track?.source?.event
    return uuid ? root.value?.querySelector(`[data-event-uuid="${CSS.escape(uuid)}"]`) ?? null : null
  }
  function locate(el: Element) {
    const track = reader.track!
    const words = messageWords(el)
    let cursor = track.source?.word ?? 0
    for (let i = 0; i <= reader.index; i++) {
      const hit = matchChunk(words, wordsOf(track.chunks[i] ?? ''), cursor)
      if (!hit) continue
      if (i === reader.index) {
        const range = document.createRange()
        range.setStart(words[hit.start]!.node, words[hit.start]!.start)
        range.setEnd(words[hit.end]!.node, words[hit.end]!.end)
        return range
      }
      cursor = hit.end + 1
    }
    return null
  }

  let frame: number | undefined
  let attempts = 0
  function update(scroll: boolean) {
    frame = undefined
    const el = index.value >= 0 && readerView.follow ? message() : null
    const range = el ? locate(el) : null
    if (range) owners.set(owner, range)
    else owners.delete(owner)
    paint()
    if (!scroll || !following.value || !root.value || !list.value) return
    if (!el) {
      // The message is outside the virtual list's rendered window; bring it in, then aim.
      if (attempts++ > 4) return
      list.value.scrollToIndex(index.value, { align: 'start' })
      frame = requestAnimationFrame(() => update(true))
      return
    }
    attempts = 0
    const view = root.value.getBoundingClientRect()
    const target = (range ?? el).getBoundingClientRect()
    if (target.top < view.top + 48 || target.bottom > view.bottom - 48) {
      list.value.scrollBy(target.top - view.top - view.height / 3)
    }
  }
  function schedule(scroll: boolean) {
    if (frame !== undefined) cancelAnimationFrame(frame)
    attempts = 0
    frame = requestAnimationFrame(() => update(scroll))
  }

  watch(
    [() => reader.track, () => reader.index, () => readerView.follow, () => readerView.synced, index],
    () => void nextTick(() => schedule(true)),
    { immediate: true },
  )

  function desync() {
    if (index.value >= 0) readerView.synced = false
  }
  useEventListener(root, 'wheel', desync, { passive: true })
  useEventListener(root, 'touchmove', desync, { passive: true })
  useEventListener(root, 'keydown', (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null
    if (target?.closest('input, textarea, [contenteditable="true"]')) return
    if (NAVIGATION.has(event.key)) desync()
  })
  // A press on the list's scroller itself, not on a message inside it, is a scrollbar drag.
  useEventListener(root, 'pointerdown', (event: PointerEvent) => {
    const target = event.target as HTMLElement | null
    if (target?.parentElement === root.value && target.scrollHeight > target.clientHeight) desync()
  })

  onScopeDispose(() => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    owners.delete(owner)
    paint()
  })

  // Virtual rows are recreated as they scroll back into view, so the highlight must be re-anchored.
  function refresh() {
    if (frame === undefined && (index.value >= 0 || owners.has(owner))) frame = requestAnimationFrame(() => update(false))
  }

  return { following, desync, refresh }
}
