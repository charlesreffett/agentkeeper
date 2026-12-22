<script setup lang="ts">
import { ref } from 'vue'
import { t } from '@/i18n'
const props = defineProps<{ value: number; vertical?: boolean; reverse?: boolean; min?: number; max?: number; offset?: number; extent?: number }>()
const emit = defineEmits<{ change: [value: number] }>()
const handle = ref<HTMLElement | null>(null)
const dragging = ref<number | null>(null)
let grabOffset = 0
function update(value: number) { emit('change', Math.max(props.min ?? 0, Math.min(props.max ?? 1, value))) }
function move(event: PointerEvent) {
  if (dragging.value !== event.pointerId) return
  const bounds = handle.value!.parentElement!.getBoundingClientRect()
  const value = props.vertical ? (event.clientX - grabOffset - bounds.left) / bounds.width : (event.clientY - grabOffset - bounds.top) / bounds.height
  const relative = (value - (props.offset ?? 0)) / (props.extent ?? 1)
  update(props.reverse ? 1 - relative : relative)
}
function start(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary) return
  event.preventDefault()
  const bounds = handle.value!.getBoundingClientRect()
  grabOffset = props.vertical
    ? event.clientX - (bounds.left + bounds.width / 2)
    : event.clientY - (bounds.top + bounds.height / 2)
  dragging.value = event.pointerId
  handle.value!.setPointerCapture(event.pointerId)
}
function key(event: KeyboardEvent) {
  const delta = props.vertical ? { ArrowLeft: -0.03, ArrowRight: 0.03 }[event.key] : { ArrowUp: -0.03, ArrowDown: 0.03 }[event.key]
  if (delta === undefined) return
  event.preventDefault()
  update(props.value + delta * (props.reverse ? -1 : 1))
}
</script>
<template>
  <div ref="handle" style="-webkit-app-region: no-drag" role="separator" tabindex="0" :aria-label="t('shell.rightPanel.resize')" :aria-orientation="vertical ? 'vertical' : 'horizontal'" :aria-valuenow="Math.round(value * 100)" :aria-valuemin="(min ?? 0) * 100" :aria-valuemax="(max ?? 1) * 100" :data-resizing="dragging !== null" class="resize-handle absolute z-20 touch-none focus-visible:outline focus-visible:outline-ring" :class="vertical ? 'w-[10px] -translate-x-1/2 cursor-col-resize' : 'h-[10px] -translate-y-1/2 cursor-row-resize'" @pointerdown="start" @pointermove="move" @pointerup="dragging = null" @pointercancel="dragging = null" @lostpointercapture="dragging = null" @keydown="key" />
</template>

<style scoped>
.resize-handle::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: color-mix(in oklab, var(--primary) 40%, transparent);
  opacity: 0;
  /* Leaving cancels pending feedback and clears it immediately. */
  transition: opacity 0s;
}
.resize-handle[aria-orientation='vertical']::after {
  left: 50%;
  right: auto;
  width: 2px;
  transform: translateX(-50%);
}
.resize-handle[aria-orientation='horizontal']::after {
  top: 50%;
  bottom: auto;
  height: 2px;
  transform: translateY(-50%);
}
@media (hover: hover) {
  .resize-handle:hover::after {
    opacity: 1;
    transition-delay: 150ms;
  }
}
.resize-handle:focus-visible::after,
.resize-handle[data-resizing='true']::after {
  opacity: 1;
  /* Cancel a hover transition already waiting on its delay. */
  transition: none;
}
</style>
