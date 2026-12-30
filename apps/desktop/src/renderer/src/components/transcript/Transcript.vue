<script setup lang="ts">
import { computed, nextTick, provide, ref, shallowRef, useAttrs, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { VList, type VListHandle } from 'virtua/vue'
import type { Attachment, ContentBlock, TranscriptEvent } from '@shared/ipc-contract'
import TextActions from './TextActions.vue'
import TranscriptEventView from './TranscriptEvent.vue'
import OpenDiffChip from '@/components/diff/OpenDiffChip.vue'
import TurnActivityGroup from './TurnActivityGroup.vue'
import ImageLightbox from '@/components/ImageLightbox.vue'
import { groupTranscript } from '@shared/transcript-grouping'
import { provideFileLinks } from '@/composables/useFileLinks'
import { t } from '@/i18n'
import { ChevronUp, ChevronDown, X } from '@/components/icons/app-icons'
import { Input } from '@/components/ui/input'
import { useSearchHighlights } from '@/composables/useSearchHighlights'
import { findMessageMatch } from '@shared/session-search'
import { useReaderFollow } from '@/composables/useReaderFollow'
import { useSessionStore } from '@/stores/sessions'
import { findOlder, readOlder, type Cursor, type MessageHit } from '@/lib/transcriptPages'
import { isSubagentEvent } from '@shared/subagents'

defineOptions({ inheritAttrs: false })

const attrs = useAttrs()
const props = defineProps<{
  events: TranscriptEvent[]
  historySession?: string
  older?: Cursor
  addQuote?: (quote: string, reply: string) => void
  searchContainer?: HTMLElement | null
  runtimeId?: string
  agentLocalId?: string
  worktreePath?: string
  roleName?: string | null
  harnessId?: string | null
  assistantName?: string | null
  streamingEventUuid?: string
  canRewrite?: boolean
  active?: boolean
  turnStartedAt?: number | null
  turnEndedAt?: number | null
}>()

provideFileLinks(() => props.worktreePath)

const emit = defineEmits<{
  'edit-submit': [uuid: string, newText: string, attachments: Attachment[]]
  'regenerate': [uuid: string]
  'scroll': [offset: number]
  'resize': []
  'navigate': []
}>()

const hoverRewriteUuid = ref<string | null>(null)
const store = useSessionStore()
const loading = ref(false)
const shifting = ref(false)
const loadFailed = ref(false)
const preview = shallowRef<TranscriptEvent[]>()
const currentItems = computed(() => groupTranscript(props.events, props.active))
// A matching narration can be inside a collapsed activity group. Show the
// exact message as its own row at the end of the search preview.
const renderItems = computed(() => {
  const events = preview.value
  if (!events?.length) return currentItems.value
  return [...groupTranscript(events.slice(0, -1)), { type: 'event' as const, event: events.at(-1)! }]
})

async function loadEarlier() {
  if (!props.older || !props.historySession || !props.agentLocalId || loading.value || preview.value) return
  emit('navigate')
  loading.value = true
  loadFailed.value = false
  shifting.value = true
  try {
    await store.prependHistory(props.historySession, props.agentLocalId)
    await nextTick()
  } catch {
    loadFailed.value = true
  } finally {
    shifting.value = false
    loading.value = false
  }
}

let previousOffset = 0
function onScroll(offset: number) {
  emit('scroll', offset)
  reader.refresh()
  if (offset < 240 && offset < previousOffset && !searchOpen.value && !loadFailed.value) void loadEarlier()
  previousOffset = offset
}

// Index of the hovered event in renderItems (for doomed calculation).
const doomedFromIndex = computed(() => {
  if (!hoverRewriteUuid.value) return -1
  return renderItems.value.findIndex((item) =>
    item.type === 'event'
      ? item.event.uuid === hoverRewriteUuid.value
      : item.turn.finalEvent?.uuid === hoverRewriteUuid.value,
  )
})

function imageBlockSrc(block: ContentBlock & { type: 'image' }): string | null {
  const source = block.source as Record<string, unknown> | undefined
  if (!source) return null
  if (source['type'] === 'base64') return `data:${source['media_type']};base64,${source['data']}`
  if (source['type'] === 'url') return source['url'] as string
  return null
}

const transcriptLightboxImages = computed(() => {
  const images: { src: string; label: string }[] = []
  for (const event of preview.value ?? props.events) {
    for (const block of event.content) {
      if (block.type === 'image') {
        const src = imageBlockSrc(block as ContentBlock & { type: 'image' })
        if (src) images.push({ src, label: t('sessions.blocks.image') })
      }
    }
  }
  return images
})

const transcriptSrcToIndex = computed(() => {
  const map = new Map<string, number>()
  transcriptLightboxImages.value.forEach((img, i) => {
    if (!map.has(img.src)) map.set(img.src, i)
  })
  return map
})

const lightboxOpen = ref(false)
const lightboxIndex = ref(0)

function openTranscriptLightbox(src: string) {
  const index = transcriptSrcToIndex.value.get(src)
  if (index === undefined) return
  lightboxIndex.value = index
  lightboxOpen.value = true
}

provide('openTranscriptLightbox', openTranscriptLightbox)

const listRef = ref<VListHandle | null>(null)
const transcriptRoot = ref<HTMLElement | null>(null)
// The list's inner element is as tall as every message together.
useResizeObserver(
  () => (listRef.value as unknown as { $el?: HTMLElement } | null)?.$el?.firstElementChild as HTMLElement | null | undefined,
  () => emit('resize'),
)
const searchOpen = ref(false)
const searchQuery = ref('')
const searchInput = ref<InstanceType<typeof Input> | null>(null)
const selectedMatch = ref(0)
const earlierMatches = shallowRef<MessageHit[]>([])
const searching = ref(false)
const searchFailed = ref(false)
const localMatches = computed(() => {
  if (!searchQuery.value.trim()) return []
  const rows = new Map<TranscriptEvent, number>()
  currentItems.value.forEach((item, index) => {
    const event = item.type === 'event' ? item.event : item.turn.finalEvent
    if (event) rows.set(event, index)
  })
  return props.events.flatMap((event, position) => findMessageMatch([event], searchQuery.value)
    ? [{ position, index: rows.get(event) }] : [])
})
const highlighted = computed(() => new Set(localMatches.value.map(match => match.index)))
const count = computed(() => localMatches.value.length + earlierMatches.value.length)
useSearchHighlights(transcriptRoot, computed(() => searchOpen.value ? searchQuery.value : ''))
const reader = useReaderFollow(transcriptRoot, listRef, renderItems)
const selectedItem = computed(() => preview.value ? renderItems.value.length - 1
  : localMatches.value[selectedMatch.value - earlierMatches.value.length]?.index)
let navigation = 0
async function openSearch(query?: string) {
  if (typeof query === 'string') searchQuery.value = query
  searchOpen.value = true
  await nextTick()
  const element = searchInput.value?.$el as HTMLInputElement | undefined
  element?.focus()
  element?.select()
}
function closeSearch() {
  searchOpen.value = false
  searchQuery.value = ''
}
async function jumpToMatch(direction: number) {
  if (!count.value) return
  const ticket = ++navigation
  selectedMatch.value = (selectedMatch.value + direction + count.value) % count.value
  const hit = earlierMatches.value[selectedMatch.value]
  reader.desync()
  emit('navigate')
  if (hit) {
    try {
      const { events } = await readOlder({ runs: [hit.run], before: hit.position + 1 })
      if (ticket !== navigation) return
      if (events.at(-1)?.uuid !== hit.uuid) throw new Error(t('sessions.search.historyError'))
      preview.value = events.filter(event => !isSubagentEvent(event))
    } catch {
      if (ticket === navigation) searchFailed.value = true
      return
    }
  } else {
    const match = localMatches.value[selectedMatch.value - earlierMatches.value.length]
    preview.value = match && match.index === undefined
      ? props.events.slice(Math.max(0, match.position - 20), match.position + 1)
      : undefined
  }
  await nextTick()
  if (ticket === navigation && selectedItem.value !== undefined) {
    listRef.value?.scrollToIndex(selectedItem.value, { align: 'start' })
  }
}
watch([searchQuery, () => props.older], ([query, cursor], _, cleanup) => {
  navigation++
  selectedMatch.value = 0
  earlierMatches.value = []
  preview.value = undefined
  searchFailed.value = false
  searching.value = false
  if (!query.trim()) return
  if (!cursor) { void jumpToMatch(0); return }
  searching.value = true
  let stale = false
  const timeout = setTimeout(async () => {
    try {
      const hits = await findOlder(cursor, query)
      if (!stale) earlierMatches.value = hits
    } catch {
      if (!stale) searchFailed.value = true
    } finally {
      if (!stale) {
        searching.value = false
        void jumpToMatch(0)
      }
    }
  }, 150)
  cleanup(() => { stale = true; clearTimeout(timeout) })
})
watch(count, total => {
  if (selectedMatch.value >= total) selectedMatch.value = 0
})

defineExpose({
  prepending: shifting,
  openSearch,
  scrollToEnd() {
    if ((searchOpen.value && searchQuery.value.trim()) || reader.following.value) return
    listRef.value?.scrollToIndex(renderItems.value.length - 1, { align: 'end' })
  },
  scrollTo(offset: number) {
    reader.desync()
    listRef.value?.scrollTo(offset)
  },
  /** The message at the top of the view, and how far through it the view starts. */
  getAnchor(): { index: number; share: number } | null {
    const h = listRef.value
    if (!h || !renderItems.value.length) return null
    const index = h.findItemIndex(h.scrollOffset)
    return { index, share: (h.scrollOffset - h.getItemOffset(index)) / (h.getItemSize(index) || 1) }
  },
  scrollToAnchor({ index, share }: { index: number; share: number }) {
    const h = listRef.value
    h?.scrollToIndex(index, { align: 'start', offset: share * h.getItemSize(index) })
  },
  getScrollMetrics(): { offset: number; scrollSize: number; viewportSize: number } | null {
    const h = listRef.value
    if (!h) return null
    return { offset: h.scrollOffset, scrollSize: h.scrollSize, viewportSize: h.viewportSize }
  },
})

const selection = ref<{ quote: string; rect: DOMRect; range: Range }>()
watch(() => props.agentLocalId, () => {
  selection.value = undefined
  previousOffset = 0
  loadFailed.value = false
  // The list is reused between sessions, and an open search keeps it from going to the newest message.
  closeSearch()
})

function captureSelection() {
  const selected = window.getSelection()
  if (!selected?.rangeCount || selected.isCollapsed) return
  const range = selected.getRangeAt(0)
  const block = range.startContainer.parentElement?.closest('[data-message-text]')
  if (!block?.contains(range.endContainer) || !transcriptRoot.value?.contains(block)) return
  const quote = selected.toString().trim()
  if (!quote) return
  // A caret collapsed at a block boundary can report (0, 0) in Chromium.
  // Anchor to a painted fragment at the focus end of the selection instead.
  const backwards = selected.focusNode === range.startContainer && selected.focusOffset === range.startOffset
  const fragments = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0)
  const rect = backwards ? fragments[0] : fragments.at(-1)
  if (rect) selection.value = { quote, rect, range: range.cloneRange() }
}
</script>

<template>
  <div ref="transcriptRoot" v-bind="attrs" class="h-full min-h-0 relative flex flex-col" data-conversation-transcript tabindex="0" @conversation-find="openSearch()"
    @mouseup="captureSelection" @keyup.shift="captureSelection"
  >
    <TextActions v-if="selection" :selection="selection" :add-quote="addQuote" @close="selection = undefined" />
    <Teleport :to="searchContainer ?? 'body'" :disabled="!searchContainer">
      <div v-if="searchOpen" class="absolute right-3 top-0 z-20 flex max-w-[calc(100%-1.5rem)] items-center gap-1 rounded-lg border bg-popover p-1.5 shadow-lg">
        <Input ref="searchInput" v-model="searchQuery" class="h-7 w-56 min-w-0 flex-1" :placeholder="t('sessions.search.inSession')" :aria-label="t('sessions.search.inSession')" @keydown.enter.prevent="jumpToMatch($event.shiftKey ? -1 : 1)" @keydown.esc.stop.prevent="closeSearch" />
        <span v-if="searching || searchFailed" class="text-xs text-muted-foreground" role="status">{{ t(searchFailed ? 'sessions.search.error' : 'sessions.search.searching') }}</span>
        <span v-else class="shrink-0 text-xs text-muted-foreground" role="status">{{ count ? selectedMatch + 1 : 0 }} / {{ count }}</span>
        <button class="rounded p-1 hover:bg-accent disabled:opacity-40" :disabled="!count" :aria-label="t('sessions.search.previous')" @click="jumpToMatch(-1)"><ChevronUp class="size-4" /></button>
        <button class="rounded p-1 hover:bg-accent disabled:opacity-40" :disabled="!count" :aria-label="t('sessions.search.next')" @click="jumpToMatch(1)"><ChevronDown class="size-4" /></button>
        <button class="rounded p-1 hover:bg-accent" :aria-label="t('sessions.search.close')" @click="closeSearch"><X class="size-4" /></button>
      </div>
    </Teleport>
    <!-- Virtual list — always rendered so scroll metrics are available when Transcript is mounted -->
    <button v-if="!renderItems.length && older && !searchOpen" class="py-2 text-sm text-muted-foreground" :disabled="loading" @click="loadEarlier">
      {{ t('sessions.search.older') }}
    </button>
    <VList
      ref="listRef"
      :data="renderItems"
      :shift="shifting"
      class="min-h-0 flex-1"
      @scroll="onScroll"
    >
      <template #default="{ item, index }">
        <div
          :data-search-match="searchOpen && (preview ? index === selectedItem : highlighted.has(index)) ? (selectedItem === index ? 'selected' : 'match') : undefined"
          :class="[
            'px-6 max-w-4xl mx-auto w-full',
            index === 0 ? 'pt-6' : 'pt-5',
            index === renderItems.length - 1 ? 'pb-6' : '',
          ]"
        >
          <button v-if="!index && older && !searchOpen" type="button" class="mx-auto mb-4 block text-xs text-muted-foreground hover:underline" :disabled="loading" @click="loadEarlier">
            {{ loading ? t('shell.agent.loading') : loadFailed ? t('sessions.search.historyError') : t('sessions.search.older') }}
          </button>
          <div v-if="item.type === 'event'" data-search-message :data-event-uuid="item.event.uuid">
            <TranscriptEventView
              :event="item.event"
              :runtime-id="runtimeId"
              :agent-name="roleName ?? undefined"
              :harness-id="harnessId"
              :assistant-name="assistantName"
              :streaming="item.event.uuid === streamingEventUuid"
              :is-doomed="doomedFromIndex >= 0 && index > doomedFromIndex"
              :can-rewrite="canRewrite && !preview"
              @hover-rewrite="hoverRewriteUuid = $event"
              @edit-submit="(uuid, newText, attachments) => emit('edit-submit', uuid, newText, attachments)"
              @regenerate="(uuid) => emit('regenerate', uuid)"
            />
          </div>
          <template v-else>
            <TurnActivityGroup
              :turn="item.turn"
              :active="!preview && active && index === renderItems.length - 1"
              :live-started-at="index === renderItems.length - 1 ? turnStartedAt : null"
              :live-ended-at="index === renderItems.length - 1 ? turnEndedAt : null"
              :streaming="!preview && active && index === renderItems.length - 1"
            />
            <div v-if="item.turn.finalEvent" data-search-message :data-event-uuid="item.turn.finalEvent.uuid">
              <TranscriptEventView
                :event="item.turn.finalEvent"
                :runtime-id="runtimeId"
                :agent-name="roleName ?? undefined"
                :harness-id="harnessId"
                :assistant-name="assistantName"
                :streaming="item.turn.finalEvent.uuid === streamingEventUuid"
                :is-doomed="doomedFromIndex >= 0 && index > doomedFromIndex"
                :can-rewrite="canRewrite && !preview"
                @hover-rewrite="hoverRewriteUuid = $event"
                @edit-submit="(uuid, newText, attachments) => emit('edit-submit', uuid, newText, attachments)"
                @regenerate="(uuid) => emit('regenerate', uuid)"
              />
            </div>
            <OpenDiffChip v-if="agentLocalId && worktreePath" :agent="agentLocalId" :worktree="worktreePath" :started-at="item.turn.startedAt" :ended-at="item.turn.endedAt" />
          </template>
        </div>
      </template>
    </VList>
  </div>

  <ImageLightbox
    :images="transcriptLightboxImages"
    :initial-index="lightboxIndex"
    :open="lightboxOpen"
    @update:open="lightboxOpen = $event"
  />
</template>
