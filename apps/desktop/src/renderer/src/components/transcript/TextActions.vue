<script setup lang="ts">
import { computed, inject, nextTick, ref, watch } from 'vue'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { Mic, Quote, Volume2 } from 'lucide-vue-next'
import { speechChunks } from '@shared/speakable'
import { player, SPEECH_LOCALE_KEY } from '@/voice/player'
import { insertDictation } from '@/lib/composerText'
import { useDictation } from '@/composables/useDictation'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'

const props = defineProps<{
  selection: { quote: string; rect: DOMRect }
  addQuote?: (quote: string, reply: string) => void
}>()
const emit = defineEmits<{ close: [] }>()
const locale = inject(SPEECH_LOCALE_KEY, undefined)
const bubble = ref<HTMLElement>()
const input = ref<HTMLTextAreaElement>()
const editing = ref(false)
const reply = ref('')
const mic = useDictation(value => {
  const field = input.value
  if (!field || !value) return
  insertDictation(field, value)
  reply.value = field.value
  field.focus()
})
const micLabel = computed(() => mic.state.value === 'listening'
  ? t('sessions.composer.stopDictation') : t('sessions.composer.dictate'))

function position() {
  const el = bubble.value
  if (!el) return
  const { left, width, bottom, top } = props.selection.rect
  const y = bottom + el.offsetHeight + 16 <= innerHeight ? bottom + 8 : top - el.offsetHeight - 8
  el.style.left = Math.max(8, Math.min(left + (width - el.offsetWidth) / 2, innerWidth - el.offsetWidth - 8)) + 'px'
  el.style.top = Math.max(8, y) + 'px'
}
watch(() => props.selection, position, { flush: 'post' })
useResizeObserver(bubble, position)
useEventListener(window, 'resize', position)
useEventListener(document, 'pointerdown', event => {
  if (!bubble.value?.contains(event.target as Node)) emit('close')
}, true)
useEventListener(document, 'keydown', event => {
  if (event.key === 'Escape') emit('close')
})
useEventListener(document, 'scroll', () => {
  if (!editing.value) emit('close')
}, true)

function read() {
  void player.speak(speechChunks(props.selection.quote), locale?.value)
  emit('close')
}

async function startReply() {
  editing.value = true
  await nextTick()
  position()
  input.value?.focus()
}

function onEnter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  add()
}

function add() {
  if (mic.state.value !== 'idle') return
  props.addQuote?.(props.selection.quote, reply.value)
  emit('close')
}
</script>

<template>
  <Teleport to="body">
    <div
      ref="bubble"
      class="fixed z-50 max-w-[calc(100vw-1rem)] rounded-xl border bg-popover text-popover-foreground shadow-lg"
      :class="editing ? 'w-80 space-y-2 p-3' : 'flex gap-1 p-1'"
    >
      <template v-if="!editing">
        <Button v-if="addQuote" size="sm" variant="ghost" @mousedown.prevent @click="startReply">
          <Quote class="size-4" />{{ t('sessions.transcript.quote') }}
        </Button>
        <Button size="sm" variant="ghost" @mousedown.prevent @click="read">
          <Volume2 class="size-4" />{{ t('sessions.transcript.readSelection') }}
        </Button>
      </template>
      <template v-else>
        <blockquote class="line-clamp-2 break-words border-l-2 border-brand pl-2 text-xs text-muted-foreground">{{ selection.quote }}</blockquote>
        <textarea
          ref="input"
          v-model="reply"
          rows="3"
          class="block w-full resize-none rounded-md border bg-background p-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          :placeholder="t('sessions.transcript.replyPlaceholder')"
          :aria-label="t('sessions.transcript.replyPlaceholder')"
          @keydown.enter.exact="onEnter"
        />
        <div class="flex items-center gap-2">
          <button
            class="rounded p-1 hover:bg-muted"
            :class="{ 'text-destructive': mic.state.value === 'listening' }"
            :disabled="mic.state.value === 'transcribing'"
            :aria-label="micLabel"
            :title="micLabel"
            @mousedown.prevent
            @click="mic.toggle"
          ><Mic :size="18" /></button>
          <span v-if="mic.state.value === 'listening'" class="text-xs tabular-nums">
            <meter :value="mic.level.value" max="0.25" class="w-12" />
            {{ t('sessions.composer.seconds', { count: mic.seconds.value }) }}
          </span>
          <span v-else-if="mic.state.value !== 'idle'" class="text-xs">{{ t(`sessions.composer.micState.${mic.state.value}`) }}</span>
          <Button size="sm" class="ml-auto" :disabled="mic.state.value !== 'idle'" @click="add">{{ t('sessions.transcript.addQuote') }}</Button>
        </div>
      </template>
    </div>
  </Teleport>
</template>
