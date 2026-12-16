<script setup lang="ts">
import { ref } from 'vue'
import { t } from '@/i18n'
import { RAIL_WIDTH } from '@/lib/sessionRail'
import { useRightPanelStore } from '@/stores/rightPanel'

const store = useRightPanelStore()
const handle = ref<HTMLElement | null>(null)
const dragging = ref(false)
let grabbedAt = 0
let moved = false

/** The rail's width on screen, which the chat's minimum can hold below the preference. */
function measure() {
  const rail = handle.value!.parentElement!.getBoundingClientRect()
  const space = handle.value!.closest('[data-rail-space]')!.getBoundingClientRect()
  return { rail, space }
}

function start(event: PointerEvent) {
  if (event.button !== 0) return
  handle.value!.setPointerCapture(event.pointerId)
  grabbedAt = event.clientX - measure().rail.left
  dragging.value = true
  moved = false
}
function move(event: PointerEvent) {
  if (!dragging.value) return
  moved = true
  const { space } = measure()
  store.setWidth((space.right - event.clientX + grabbedAt) / space.width)
}
function stop() {
  if (!dragging.value) return
  dragging.value = false
  if (!moved) return
  // Past the limits the rail stops but the preference would not.
  const { rail, space } = measure()
  store.setWidth(rail.width / space.width)
}

function keydown(event: KeyboardEvent) {
  const { rail, space } = measure()
  const current = rail.width / space.width
  const next = { ArrowLeft: current + RAIL_WIDTH.step, ArrowRight: current - RAIL_WIDTH.step, Home: RAIL_WIDTH.min, End: RAIL_WIDTH.max }[event.key]
  if (next === undefined) return
  event.preventDefault()
  store.setWidth(next)
}
</script>

<template>
  <div
    ref="handle"
    role="separator"
    tabindex="0"
    aria-orientation="vertical"
    :aria-label="t('shell.rightPanel.resize')"
    :aria-valuenow="Math.round(store.width * 100)"
    :aria-valuemin="RAIL_WIDTH.min * 100"
    :aria-valuemax="RAIL_WIDTH.max * 100"
    class="group absolute inset-y-0 left-0 z-[2] w-1.5 cursor-col-resize touch-none focus-visible:outline-none"
    @pointerdown="start"
    @pointermove="move"
    @pointerup="stop"
    @pointercancel="stop"
    @lostpointercapture="stop"
    @dblclick="store.setWidth(RAIL_WIDTH.default)"
    @keydown="keydown"
  >
    <div class="h-full w-0.5 transition-colors group-hover:bg-primary/40 group-focus-visible:bg-primary" :class="dragging && 'bg-primary/60'" />
  </div>
</template>
