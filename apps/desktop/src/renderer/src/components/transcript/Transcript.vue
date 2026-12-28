<script setup lang="ts">
import { computed, nextTick, provide, ref, useAttrs, watch } from 'vue'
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

defineOptions({ inheritAttrs: false })

const attrs = useAttrs()
const props = defineProps<{
  events: TranscriptEvent[]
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
const renderItems = computed(() => groupTranscript(props.events, props.active))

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
  for (const event of props.events) {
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
const searchMatches = computed(() => renderItems.value.flatMap((item, index) => {
  const event = item.type === 'event' ? item.event : item.turn.finalEvent
  return event && findMessageMatch([event], searchQuery.value) ? [index] : []
}))
useSearchHighlights(transcriptRoot, computed(() => searchOpen.value ? searchQuery.value : ''))
const reader = useReaderFollow(transcriptRoot, listRef, renderItems)
const selectedItem = computed(() => searchOpen.value ? searchMatches.value[selectedMatch.value] : undefined)
async function openSearch() {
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
function jumpToMatch(direction: number) {
  const count = searchMatches.value.length
  if (!count) return
  selectedMatch.value = (selectedMatch.value + direction + count) % count
  reader.desync()
  emit('navigate')
  listRef.value?.scrollToIndex(searchMatches.value[selectedMatch.value]!, { align: 'start' })
}
watch(searchQuery, () => {
  selectedMatch.value = 0
  void nextTick(() => jumpToMatch(0))
})
watch(searchMatches, () => {
  if (selectedMatch.value >= searchMatches.value.length) selectedMatch.value = 0
})
function onFindKey(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
    event.preventDefault()
    event.stopPropagation()
    void openSearch()
  }
}

defineExpose({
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
  <div ref="transcriptRoot" v-bind="attrs" class="h-full min-h-0 relative flex flex-col" data-conversation-transcript tabindex="0" @keydown="onFindKey" @conversation-find="openSearch"
    @mouseup="captureSelection" @keyup.shift="captureSelection"
  >
    <TextActions v-if="selection" :selection="selection" :add-quote="addQuote" @close="selection = undefined" />
    <Teleport :to="searchContainer ?? 'body'" :disabled="!searchContainer">
      <div v-if="searchOpen" class="absolute right-3 top-0 z-20 flex max-w-[calc(100%-1.5rem)] items-center gap-1 rounded-lg border bg-popover p-1.5 shadow-lg">
        <Input ref="searchInput" v-model="searchQuery" class="h-7 w-56 min-w-0 flex-1" :placeholder="t('sessions.search.inSession')" :aria-label="t('sessions.search.inSession')" @keydown.enter.prevent="jumpToMatch($event.shiftKey ? -1 : 1)" @keydown.esc.stop.prevent="closeSearch" />
        <span class="shrink-0 text-xs text-muted-foreground" role="status">{{ searchMatches.length ? selectedMatch + 1 : 0 }} / {{ searchMatches.length }}</span>
        <button class="rounded p-1 hover:bg-accent disabled:opacity-40" :disabled="!searchMatches.length" :aria-label="t('sessions.search.previous')" @click="jumpToMatch(-1)"><ChevronUp class="size-4" /></button>
        <button class="rounded p-1 hover:bg-accent disabled:opacity-40" :disabled="!searchMatches.length" :aria-label="t('sessions.search.next')" @click="jumpToMatch(1)"><ChevronDown class="size-4" /></button>
        <button class="rounded p-1 hover:bg-accent" :aria-label="t('sessions.search.close')" @click="closeSearch"><X class="size-4" /></button>
      </div>
    </Teleport>
    <!-- Virtual list — always rendered so scroll metrics are available when Transcript is mounted -->
    <VList
      ref="listRef"
      :data="renderItems"
      class="min-h-0 flex-1"
      @scroll="emit('scroll', $event); reader.refresh()"
    >
      <template #default="{ item, index }">
        <div
          :data-search-match="searchOpen && searchMatches.includes(index) ? (selectedItem === index ? 'selected' : 'match') : undefined"
          :class="[
            'px-6 max-w-4xl mx-auto w-full',
            index === 0 ? 'pt-6' : 'pt-5',
            index === renderItems.length - 1 ? 'pb-6' : '',
          ]"
        >
          <div v-if="item.type === 'event'" data-search-message :data-event-uuid="item.event.uuid">
            <TranscriptEventView
              :event="item.event"
              :runtime-id="runtimeId"
              :agent-name="roleName ?? undefined"
              :harness-id="harnessId"
              :assistant-name="assistantName"
              :streaming="item.event.uuid === streamingEventUuid"
              :is-doomed="doomedFromIndex >= 0 && index > doomedFromIndex"
              :can-rewrite="canRewrite"
              @hover-rewrite="hoverRewriteUuid = $event"
              @edit-submit="(uuid, newText, attachments) => emit('edit-submit', uuid, newText, attachments)"
              @regenerate="(uuid) => emit('regenerate', uuid)"
            />
          </div>
          <template v-else>
            <TurnActivityGroup
              :turn="item.turn"
              :active="active && index === renderItems.length - 1"
              :live-started-at="index === renderItems.length - 1 ? turnStartedAt : null"
              :live-ended-at="index === renderItems.length - 1 ? turnEndedAt : null"
              :streaming="active && index === renderItems.length - 1"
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
                :can-rewrite="canRewrite"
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
