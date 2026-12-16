<script setup lang="ts">
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { annotationAttachments, type AnnotationBox } from '@/lib/browserAttachment'
import { useRightPanelStore } from '@/stores/rightPanel'
import { t } from '@/i18n'

const props = defineProps<{ session: string; url: string; image: string }>()
const emit = defineEmits<{ close: [] }>()
const store = useRightPanelStore()

const image = ref<HTMLImageElement | null>(null)
const note = ref('')
/** Fractions of the image, so it survives the dialog being resized. */
const box = ref<AnnotationBox | null>(null)
let origin: { x: number; y: number } | null = null

function position(event: PointerEvent) {
  const rect = image.value!.getBoundingClientRect()
  const clamp = (value: number) => Math.min(1, Math.max(0, value))
  return { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) }
}
function start(event: PointerEvent) {
  if (event.button !== 0) return
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  origin = position(event)
  box.value = null
}
function move(event: PointerEvent) {
  if (!origin) return
  const end = position(event)
  box.value = { x: Math.min(origin.x, end.x), y: Math.min(origin.y, end.y), width: Math.abs(end.x - origin.x), height: Math.abs(end.y - origin.y) }
}
function finish() {
  origin = null
  if (box.value && (box.value.width < 0.005 || box.value.height < 0.005)) box.value = null
}

function attach() {
  const source = image.value!
  const { naturalWidth: width, naturalHeight: height } = source
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')!
  context.drawImage(source, 0, 0)
  const marked = box.value && { x: box.value.x * width, y: box.value.y * height, width: box.value.width * width, height: box.value.height * height }
  if (marked) {
    const line = Math.max(3, Math.round(width / 400))
    // White under red keeps the box visible on a red page.
    for (const [color, size] of [['#ffffff', line * 2], ['#e11d48', line]] as const) {
      context.strokeStyle = color
      context.lineWidth = size
      context.strokeRect(marked.x, marked.y, marked.width, marked.height)
    }
  }
  store.pendingAttachments = {
    session: props.session,
    attachments: annotationAttachments({ url: props.url, note: note.value, image: canvas.toDataURL('image/png').split(',')[1]!, box: marked, width, height }),
  }
  emit('close')
}
</script>

<template>
  <Dialog :open="true" @update:open="(value: boolean) => !value && emit('close')">
    <DialogContent class="max-w-3xl">
      <DialogHeader>
        <DialogTitle>{{ t('shell.browser.annotate') }}</DialogTitle>
        <p class="text-sm text-muted-foreground">{{ t('shell.browser.annotation.hint') }}</p>
      </DialogHeader>
      <div class="flex justify-center rounded-md border bg-muted">
        <div class="relative cursor-crosshair touch-none select-none" @pointerdown="start" @pointermove="move" @pointerup="finish" @pointercancel="finish">
          <img ref="image" :src="`data:image/png;base64,${props.image}`" alt="" draggable="false" class="block max-h-[55vh] max-w-full" />
          <div
            v-if="box"
            class="pointer-events-none absolute border-2 border-rose-600 outline outline-1 outline-white"
            :style="{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }"
          />
        </div>
      </div>
      <label class="grid gap-1.5 text-sm font-medium">
        {{ t('shell.browser.annotation.note') }}
        <textarea v-model="note" rows="3" class="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" :placeholder="t('shell.browser.annotation.placeholder')" />
      </label>
      <DialogFooter>
        <Button variant="ghost" size="sm" @click="emit('close')">{{ t('shell.browser.annotation.cancel') }}</Button>
        <Button size="sm" :disabled="!box && !note.trim()" @click="attach">{{ t('shell.browser.annotation.attach') }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
