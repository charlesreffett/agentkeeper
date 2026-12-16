<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, ref, watch } from 'vue'
import { StatusDot } from '@/components/ui/status-dot'
import { useSessionApprovals } from '@/composables/useApprovals'
import { t } from '@/i18n'
import { FLOATING_CHAT, heightShare, isDrag, snapChat } from '@/lib/floatingChat'
import { agentStatusDot } from '@/lib/sessionDetails'
import { liveSessionTitle } from '@/lib/sessionTitle'
import { useRightPanelStore } from '@/stores/rightPanel'
import { useSessionStore } from '@/stores/sessions'

// The chat stays in this one element in both layouts. Remounting it would lose
// the draft, the scroll position, and whatever is streaming.
const props = defineProps<{ floating: boolean; sessionId: string }>()
const store = useRightPanelStore()
const sessions = useSessionStore()

const root = ref<HTMLElement | null>(null)
const bar = ref<HTMLElement | null>(null)
const collapsed = computed(() => props.floating && store.chatCollapsed)

const session = computed(() => sessions.getSession(props.sessionId))
const { pending } = useSessionApprovals(computed(() => props.sessionId))
const title = computed(() => (session.value && liveSessionTitle(session.value)) ?? t('sessions.floating.chat'))
const status = computed(() => {
  if (pending.value.length) return t('sessions.approval.awaiting')
  if (!session.value) return ''
  return t(`sessions.status.${session.value.isDraft ? 'draft' : session.value.status}`)
})

function measure() {
  const chat = root.value!.getBoundingClientRect()
  const space = root.value!.closest('[data-rail-space]')!.getBoundingClientRect()
  return { chat, space }
}

// ── Moving ───────────────────────────────────────────────────────────────────

let press: { id: number; from: { x: number; y: number } } | null = null
let dragged = false
const offset = ref<{ x: number; y: number } | null>(null)
const settled = ref(0)

function onPointerDown(event: PointerEvent) {
  dragged = false
  if (!props.floating || event.button !== 0 || !event.isPrimary) return
  const target = event.target as Element
  const handle = target.closest('[data-chat-handle]')
  // Popovers opened from the header are inside it.
  const control = target.closest('button, a, input, select, textarea, [data-reka-popper-content-wrapper]')
  if (!handle || (control && control !== handle)) return
  press = { id: event.pointerId, from: { x: event.clientX, y: event.clientY } }
}
useEventListener(window, 'pointermove', (event) => {
  if (press?.id !== event.pointerId) return
  if (!event.buttons) return drop()
  const to = { x: event.clientX, y: event.clientY }
  if (!offset.value) {
    if (!isDrag(press.from, to)) return
    dragged = true
    // Only now: a captured click would miss the bar's button.
    root.value!.setPointerCapture(event.pointerId)
  }
  const { chat, space } = measure()
  const at = offset.value ?? { x: 0, y: 0 }
  const within = (wanted: number, low: number, high: number) => Math.min(Math.max(low, high), Math.max(Math.min(low, high), wanted))
  const { gap } = FLOATING_CHAT
  offset.value = {
    x: within(to.x - press.from.x, space.left + gap - (chat.left - at.x), space.right - gap - (chat.right - at.x)),
    y: within(to.y - press.from.y, space.top + gap - (chat.top - at.y), space.bottom - gap - (chat.bottom - at.y)),
  }
})
/** Without a place to drop it, the chat goes back to where it was. */
function drop(to?: { x: number; y: number }) {
  const from = press?.from
  press = null
  if (!offset.value) return
  if (from && to) {
    const { chat, space } = measure()
    store.placeChat(snapChat({ start: store.chatPlacement, from, to, size: chat, space }))
  }
  offset.value = null
  settled.value++
}
useEventListener(window, 'pointerup', (event) => {
  if (press?.id === event.pointerId) drop({ x: event.clientX, y: event.clientY })
})
useEventListener(window, 'pointercancel', () => drop())
watch([() => props.floating, () => props.sessionId, collapsed], () => drop(), { flush: 'sync' })

// Runs before the DOM changes, so this measures where the chat was.
watch([() => store.chatPlacement.side, () => store.chatPlacement.edge, settled], async () => {
  if (!props.floating || !root.value) return
  const before = root.value.getBoundingClientRect()
  await nextTick()
  if (!root.value || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const after = root.value.getBoundingClientRect()
  const [x, y] = [before.left - after.left, before.top - after.top]
  if (!x && !y) return
  // An animation leaves no transform behind. One would contain and clip the chat's popovers.
  root.value.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' })
})

const announcement = ref('')
watch([() => store.chatPlacement.side, () => store.chatPlacement.edge], ([side, edge]) => {
  if (props.floating) announcement.value = t(`sessions.floating.at.${edge}-${side}`)
})

// ── Collapsing ───────────────────────────────────────────────────────────────

watch(collapsed, (value) => {
  // The control that had focus is gone.
  if (value) bar.value?.focus()
}, { flush: 'post' })
async function expand(event: MouseEvent) {
  // The click that ends a drag; keyboard clicks have no detail.
  if (dragged && event.detail) return
  store.chatCollapsed = false
  await nextTick()
  root.value?.querySelector('textarea')?.focus()
}

// ── Resizing ─────────────────────────────────────────────────────────────────

const handle = ref<HTMLElement | null>(null)
const resizing = ref(false)
let grabbedAt = 0
let resized = false

const freeEdge = (chat: DOMRect) => (store.chatPlacement.edge === 'bottom' ? chat.top : chat.bottom)
function resize(height: number) {
  store.placeChat({ height: heightShare(height, measure().space.height) })
}
function startResize(event: PointerEvent) {
  if (event.button !== 0) return
  handle.value!.setPointerCapture(event.pointerId)
  grabbedAt = event.clientY - freeEdge(measure().chat)
  resizing.value = true
  resized = false
}
function moveResize(event: PointerEvent) {
  if (!resizing.value) return
  const { chat } = measure()
  const edge = event.clientY - grabbedAt
  if (!resized && edge === freeEdge(chat)) return
  resized = true
  resize(store.chatPlacement.edge === 'bottom' ? chat.bottom - edge : edge - chat.top)
}
function resizeKey(event: KeyboardEvent) {
  const { chat, space } = measure()
  const grow = store.chatPlacement.edge === 'bottom' ? 'ArrowUp' : 'ArrowDown'
  const shrink = store.chatPlacement.edge === 'bottom' ? 'ArrowDown' : 'ArrowUp'
  const next = { [grow]: chat.height + 24, [shrink]: chat.height - 24, Home: 0, End: space.height }[event.key]
  if (next === undefined) return
  event.preventDefault()
  resize(next)
}
</script>

<template>
  <div
    ref="root"
    class="isolate"
    :class="floating
      ? ['floating rounded-xl border bg-background shadow-dialog', collapsed && 'collapsed', offset && 'dragging', store.chatPlacement.side, store.chatPlacement.edge, pending.length && collapsed && '!border-amber-500']
      : 'min-w-0 flex-1 overflow-hidden'"
    :style="floating ? { '--height-share': store.chatPlacement.height, transform: offset ? `translate(${offset.x}px, ${offset.y}px)` : undefined } : undefined"
    :role="floating ? 'region' : undefined"
    :aria-label="floating ? t('sessions.floating.chat') : undefined"
    @pointerdown="onPointerDown"
  >
    <button
      v-if="collapsed"
      ref="bar"
      type="button"
      data-chat-handle
      aria-expanded="false"
      class="bar absolute inset-0 z-10 flex items-center gap-2 rounded-[inherit] px-3 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      :class="pending.length ? 'bg-amber-500/15' : 'hover:bg-muted'"
      :title="t('sessions.floating.expand')"
      @click="expand"
    >
      <StatusDot v-if="!pending.length" :variant="agentStatusDot(session?.isDraft ? 'idle' : session?.status ?? 'idle')" />
      <span class="min-w-0 flex-1 truncate font-medium">{{ title }}</span>
      <span class="shrink-0" :class="pending.length ? 'font-medium text-amber-700 dark:text-amber-300' : 'text-muted-foreground'">{{ status }}</span>
    </button>
    <!-- Hidden by visibility, not display: the transcript keeps its size, and so its place. -->
    <div class="pane" :inert="collapsed">
      <slot />
    </div>
    <div
      v-if="floating && !collapsed"
      ref="handle"
      role="separator"
      tabindex="0"
      aria-orientation="horizontal"
      :aria-label="t('sessions.floating.resize')"
      :aria-valuenow="Math.round(store.chatPlacement.height * 100)"
      aria-valuemin="0"
      aria-valuemax="100"
      class="resize group absolute inset-x-0 z-10 h-1.5 cursor-ns-resize touch-none focus-visible:outline-none"
      @pointerdown="startResize"
      @pointermove="moveResize"
      @lostpointercapture="resizing = false"
      @keydown="resizeKey"
    >
      <div class="mx-auto h-0.5 w-full transition-colors group-hover:bg-primary/40 group-focus-visible:bg-primary" :class="resizing && 'bg-primary/60'" />
    </div>
    <p class="sr-only" role="status">{{ announcement }}</p>
    <p class="sr-only" role="status">{{ collapsed && pending.length ? t('sessions.approval.awaiting') : '' }}</p>
  </div>
</template>

<style scoped>
.pane {
  height: 100%;
}
/* 0.75rem is the gap on each side and 20rem the least height; lib/floatingChat.ts has both too. */
.floating {
  --room: calc(100cqh - 1.5rem);
  --chat-height: clamp(min(20rem, var(--room)), var(--height-share) * var(--room), var(--room));
  /* What the composer can take without pushing its own buttons out of a short chat. */
  --chat-list-room: calc(var(--chat-height) - 14rem);
  --chat-draft-room: calc(var(--chat-height) - 15rem);
  position: absolute;
  /* Above a browser page, which BrowserPages.vue puts at 1. */
  z-index: 2;
  width: min(24rem, 100cqw - 1.5rem);
  height: var(--chat-height);
  /* Not hidden, which focus could still scroll. */
  overflow: clip;
}
.floating .pane {
  height: calc(var(--chat-height) - 2px);
}
.left { left: 0.75rem; }
.right { right: 0.75rem; }
.top { top: 0.75rem; }
.bottom { bottom: 0.75rem; }
.collapsed {
  height: 2.5rem;
}
.collapsed .pane {
  visibility: hidden;
}
.bar {
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.dragging,
.dragging .bar,
.dragging :deep([data-chat-handle]) {
  cursor: grabbing;
}
.top > .resize { bottom: 0; }
.bottom > .resize { top: 0; }
.top > .resize > div { margin-top: 0.25rem; }
</style>
