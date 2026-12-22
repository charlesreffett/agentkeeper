<script setup lang="ts">
import { useRightPanelStore } from '@/stores/rightPanel'
import { useReviewNotes } from '@/composables/useReviewNotes'
import { ref, nextTick, watch, computed, toRaw } from 'vue'
import { OctagonX, Plus, SquareSlash, SendHorizontal } from '@/components/icons/app-icons'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useCommandAutocomplete } from '@/composables/useCommandAutocomplete'
import { useFileMentions } from '@/composables/useFileMentions'
import CommandAutocomplete from '@/components/CommandAutocomplete.vue'
import FileMentionList from '@/components/FileMentionList.vue'
import ImageLightbox from '@/components/ImageLightbox.vue'
import { HintTooltip } from '@/components/ui/tooltip'
import { appendQuote, insertDictation } from '@/lib/composerText'
import { deliveryShortcut } from '@/lib/messageDelivery'
import type { Attachment, FileSearchResult, Invocable } from '../../../shared/ipc-contract'

const props = defineProps<{
  sessionLocalId?: string
  voiceTarget?: string
  conversation?: boolean
  disabled?: boolean
  isRunning?: boolean
  placeholder?: string
  autofocus?: boolean
  projectPath?: string | null
  /** Session worktree; `@` file search is rooted here when set. */
  worktreePath?: string | null
  /** Harness the session runs on; decides which skills the `/` menu offers. */
  harnessId?: string | null
  midTurnDelivery?: 'queue' | 'steer'
  roleName?: string | null
  agencyName?: string | null
  suggestion?: string | null
}>()

const emit = defineEmits<{
  send: [text: string, attachments: Attachment[], settle: (successful: boolean) => void]
  steer: [text: string, attachments: Attachment[], settle: (successful: boolean) => void]
  stop: []
  draftChange: [text: string]
  suggestionDismissed: []
  suggestionAccepted: []
}>()

const text = ref('')
const reviewPanel = useRightPanelStore()
const reviewNotes = useReviewNotes(() => props.sessionLocalId ?? '')
const stagedReview = ref<Array<{ session: string; text: string; ids: string[] }>>([])
watch(() => [reviewPanel.pendingReview, props.sessionLocalId] as const, async ([pending, session]) => {
  if (!pending || pending.session !== session) return
  text.value = [text.value, pending.text].filter(Boolean).join('\n\n')
  reviewPanel.pendingReview = null
  stagedReview.value.push({ session: pending.session, text: pending.text, ids: [...pending.ids] })
}, { immediate: true })
const textarea = ref<HTMLTextAreaElement | null>(null)
import { Mic } from 'lucide-vue-next'
import { onUnmounted } from 'vue'
import { useDictation } from '@/composables/useDictation'
import { useSettingsQuery } from '@/composables/useSettingsQuery'
import { t } from '@/i18n'
const { settings: voiceSettings } = useSettingsQuery()
const voice = computed(() => voiceSettings.value?.voice)
function insertTranscript(value: string) {
  const el = textarea.value
  if (!el || !value) return
  insertDictation(el, value)
  text.value = el.value
  el.focus()
  syncCaret()
}
const mic = useDictation(insertTranscript)
watch(() => props.voiceTarget, () => mic.cancel())
watch(text, () => {
  // A pending result must never replace a new draft or a selection made
  // after the original message was sent.
  if (mic.state.value === 'transcribing') mic.cancel()
}, { flush: 'sync' })
let held = false
function releaseKey(event?: KeyboardEvent) {
  if (held && (!event || event.code === 'Space')) {
    held = false
    void mic.stop()
  }
}
window.addEventListener('keyup', releaseKey)
const blur = () => {
  held = false
  mic.cancel()
}
window.addEventListener('blur', blur)
onUnmounted(() => {
  window.removeEventListener('keyup', releaseKey)
  window.removeEventListener('blur', blur)
})
const attachments = ref<Attachment[]>([])
watch(() => [reviewPanel.pendingAttachments, props.sessionLocalId] as const, ([pending, session]) => {
  if (!pending || pending.session !== session) return
  attachments.value.push(...pending.attachments.map(toRaw))
  reviewPanel.pendingAttachments = null
  textarea.value?.focus()
}, { immediate: true })
const sending = ref(false)
const lightboxOpen = ref(false)
const lightboxIndex = ref(0)

const imageAttachments = computed(() =>
  attachments.value.filter((a) => a.mimeType.startsWith('image/')),
)

const lightboxImages = computed(() =>
  imageAttachments.value.map((a) => ({ src: `data:${a.mimeType};base64,${a.content}`, label: a.name })),
)

function openLightbox(index: number) {
  lightboxIndex.value = index
  lightboxOpen.value = true
}

const { projects } = useProjectsQuery()
// Context is the session's own project — no app-wide focus fallback.
const resolvedProjectPath = computed(() => props.projectPath ?? '')

const isMac = /Mac/i.test(navigator.platform)
const defaultMidTurnDelivery = computed(() => props.midTurnDelivery ?? 'queue')
const oppositeMidTurnDelivery = computed<'queue' | 'steer'>(() =>
  defaultMidTurnDelivery.value === 'queue' ? 'steer' : 'queue',
)

const defaultShortcutLabel = computed(() => t('sessions.composer.keyEnter'))
const oppositeShortcutLabel = computed(() => `${isMac ? t('sessions.composer.keyCommand') : t('sessions.composer.keyControl')}+${t('sessions.composer.keyEnter')}`)
const deliveryLabel = (mode: 'queue' | 'steer') => mode === 'steer' ? t('sessions.composer.steer') : t('sessions.composer.queue')
const runningSendHints = computed(() => [
  { label: deliveryLabel(defaultMidTurnDelivery.value), shortcut: 'Enter' },
  { label: deliveryLabel(oppositeMidTurnDelivery.value), shortcut: 'Mod+Enter' }, // i18n-ignore: shortcut
])

const ac = useCommandAutocomplete(text, resolvedProjectPath, computed(() => props.harnessId))

const caret = ref(0)
const focused = ref(false)
const mentionRoot = computed(() => props.worktreePath || props.projectPath || null)
const mentions = useFileMentions(text, caret, mentionRoot, focused)

function syncCaret() {
  const el = textarea.value
  if (el) caret.value = el.selectionStart
}

// Programmatic text swaps (send, draft restore, `/` insert) fire no DOM event.
watch(text, (value) => {
  emit('draftChange', value)
  void nextTick(() => {
    if (document.activeElement === textarea.value) syncCaret()
  })
})

function onComposerFocus() {
  focused.value = true
  syncCaret()
  mentions.reopen()
}

function onComposerBlur() {
  mentions.close()
  focused.value = false
}

function applyMention(item: FileSearchResult) {
  const next = mentions.insertion(item)
  if (!next) return
  text.value = next.text
  caret.value = next.caret
  void nextTick(() => {
    const el = textarea.value
    if (!el) return
    el.focus()
    el.setSelectionRange(next.caret, next.caret)
  })
}

function onMentionKeyDown(event: KeyboardEvent): boolean {
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    mentions.moveUp()
    return true
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    mentions.moveDown()
    return true
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    mentions.close()
    return true
  }
  const plainEnter = event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
  if ((event.key === 'Tab' && !event.shiftKey) || plainEnter) {
    const item = mentions.selected()
    if (item) {
      event.preventDefault()
      applyMention(item)
      return true
    }
    // Results are still on their way; don't send or tab away mid-mention.
    if (mentions.state.value === 'loading') {
      event.preventDefault()
      return true
    }
  }
  return false
}

function applyInvocable(item: Invocable) {
  text.value = ac.insertion(item)
  ac.close()
  void nextTick(() => {
    const el = textarea.value
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  })
}

function deliver(mode: 'send' | 'steer') {
  const v = text.value.trim()
  if ((!v && attachments.value.length === 0) || props.disabled || sending.value) return false
  mic.cancel()
  const sentAttachments = attachments.value.map(toRaw)
  sending.value = true
  const reviewBatches = stagedReview.value.filter(batch => batch.session === props.sessionLocalId && v.includes(batch.text))
  const settle = (successful: boolean) => {
    if (successful) {
      for (const batch of reviewBatches) {
        for (const id of batch.ids) void window.agentkeeper.reviewNotes.status(batch.session, id, 'sent')
          .then(() => reviewNotes.notes.refetch())
          .catch(error => console.error('Failed to record review feedback delivery', error))
      }
      stagedReview.value = stagedReview.value.filter(batch => !reviewBatches.includes(batch))
      clearIfMatches(v, sentAttachments)
    }
    sending.value = false
  }
  if (mode === 'steer') emit('steer', v, sentAttachments, settle)
  else emit('send', v, sentAttachments, settle)
  return true
}

function send() {
  return deliver('send')
}

function deliverDefault() {
  if (props.isRunning) deliver(defaultMidTurnDelivery.value === 'queue' ? 'send' : 'steer')
  else send()
}

function deliverOpposite() {
  if (!props.isRunning) return
  deliver(oppositeMidTurnDelivery.value === 'queue' ? 'send' : 'steer')
}

/**
 * Clear the payload that was just delivered, but only if the composer still
 * contains that exact payload. The parent calls this after its async send has
 * succeeded; keeping the comparison here also avoids erasing anything the user
 * typed while a follow-up message was in flight.
 */
function clearIfMatches(sentText: string, sentAttachments: Attachment[]) {
  const sameAttachments =
    attachments.value.length === sentAttachments.length &&
    attachments.value.every((attachment, index) => {
      const sent = sentAttachments[index]
      return sent != null &&
        attachment.name === sent.name &&
        attachment.mimeType === sent.mimeType &&
        attachment.content === sent.content
    })
  if (text.value.trim() !== sentText || !sameAttachments) return
  text.value = ''
  attachments.value = []
}

function acceptSuggestion() {
  if (!props.suggestion || text.value || attachments.value.length > 0) return
  text.value = props.suggestion
  emit('suggestionAccepted')
  void nextTick(() => {
    textarea.value?.focus()
    textarea.value?.setSelectionRange(text.value.length, text.value.length)
  })
}

function onKeyDown(event: KeyboardEvent) {
  if (
    !props.conversation &&
    voice.value &&
    event.code === 'Space' &&
    (voice.value.pushToTalkShortcut === 'Control+Space' ? event.ctrlKey : event.altKey)
  ) {
    event.preventDefault()
    if (!event.repeat && mic.state.value === 'idle') {
      held = true
      void mic.start()
    }
    return
  }
  if (event.isComposing) return
  if (!ac.isOpen.value && mentions.isOpen.value && onMentionKeyDown(event)) return
  if (ac.isOpen.value) {
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      ac.moveUp()
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      ac.moveDown()
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      ac.close()
      return
    }
    if (event.key === 'Tab' && !event.shiftKey) {
      const item = ac.selectIndex(Math.max(ac.selectedIndex.value, 0))
      if (item) {
        event.preventDefault()
        applyInvocable(item)
        return
      }
    }
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      const item = ac.selectIndex(ac.selectedIndex.value)
      if (item) {
        event.preventDefault()
        applyInvocable(item)
        return
      }
      // No item selected — close autocomplete, let normal Enter behavior proceed
      ac.close()
    }
  }
  const plainTab = event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
  if (plainTab && props.suggestion && !text.value && attachments.value.length === 0) {
    event.preventDefault()
    acceptSuggestion()
    return
  }
  if (event.key === 'Escape' && props.suggestion) {
    event.preventDefault()
    emit('suggestionDismissed')
    return
  }
  const shortcut = deliveryShortcut({
    key: event.key,
    metaKey: event.metaKey,
    ctrlKey: event.ctrlKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey,
    isRunning: props.isRunning ?? false,
    platformModifier: isMac ? 'meta' : 'ctrl',
  })
  if (!shortcut) return
  event.preventDefault()
  if (shortcut === 'opposite') deliverOpposite()
  else deliverDefault()
}

const projectName = computed(() => {
  const path = resolvedProjectPath.value
  const match = projects.value.find((p) => p.path === path)
  return match?.name ?? path.split('/').filter(Boolean).pop() ?? ''
})

const defaultPlaceholder = computed(() => {
  const parts: string[] = [t('sessions.composer.message')]
  if (projectName.value) parts.push(projectName.value)
  if (props.agencyName) parts.push(props.agencyName)
  if (props.roleName) parts.push(props.roleName)
  return parts.join(' · ')
})

watch(
  () => props.autofocus,
  (val) => {
    if (val) {
      void nextTick(() => textarea.value?.focus())
    }
  },
  { immediate: true },
)

async function openFilePicker() {
  const picked = await window.agentkeeper.dialog.openFiles()
  attachments.value.push(...picked)
}

function removeAttachment(index: number) {
  attachments.value.splice(index, 1)
}

async function handlePaste(event: ClipboardEvent) {
  const items = event.clipboardData?.items
  if (!items) return
  const imageItems: DataTransferItem[] = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (item && item.kind === 'file' && item.type.startsWith('image/')) {
      imageItems.push(item)
    }
  }
  if (imageItems.length === 0) return
  event.preventDefault()
  const promises = imageItems.map((item) => new Promise<void>((resolve) => {
    const file = item.getAsFile()
    if (!file) { resolve(); return }
    const mimeType = file.type || 'image/png'
    const ext = mimeType.split('/')[1] ?? 'png'
    const name = `pasted-image-${Date.now()}.${ext}`
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = reader.result as string
      const base64 = dataUrl.split(',')[1]
      if (base64) {
        attachments.value.push({ name, mimeType, content: base64 })
      }
      resolve()
    }
    reader.onerror = () => resolve()
    reader.readAsDataURL(file)
  }))
  await Promise.all(promises)
}

function addQuote(quote: string, reply: string) {
  text.value = appendQuote(text.value, quote, reply)
  void nextTick(() => {
    const input = textarea.value
    if (!input) return
    input.focus()
    input.setSelectionRange(input.value.length, input.value.length)
    syncCaret()
  })
}

defineExpose({
  addQuote,
  send, insertTranscript, cancelMic: mic.cancel,
  getText: () => text.value,
  setText: (v: string) => { text.value = v },
  getAttachments: () => attachments.value.map(toRaw),
  setAttachments: (v: Attachment[]) => { attachments.value = v },
  clearIfMatches,
})
</script>

<template>
  <div class="bg-card/50 [container:composer/inline-size]">
    <div class="max-w-4xl mx-auto p-4 composer-narrow:p-2">
      <slot name="queue" />
      <div class="relative">
        <FileMentionList
          v-if="mentions.isOpen.value && !ac.isOpen.value"
          :results="mentions.results.value"
          :state="mentions.state.value"
          :selected-index="mentions.selectedIndex.value"
          @select="applyMention"
        />
        <CommandAutocomplete
          v-else-if="ac.isOpen.value"
          :suggestions="ac.suggestions.value"
          :selected-index="ac.selectedIndex.value"
          @select="applyInvocable"
          @close="ac.close()"
        />
        <div v-if="$slots.context" class="relative z-10 ml-5 -mb-px flex w-fit max-w-[calc(100%-2.5rem)] composer-narrow:ml-2 composer-narrow:max-w-[calc(100%-1rem)] items-center rounded-t-xl border border-border bg-card px-1.5 py-1 shadow-sm">
          <slot name="context" />
        </div>
        <div
          class="rounded-2xl border border-border bg-background shadow-lg shadow-black/10 transition"
        >
          <button
            v-if="suggestion && !text && attachments.length === 0"
            type="button"
            class="flex w-full items-center gap-2 border-b border-border/70 px-4 py-2 text-left text-sm text-muted-foreground hover:bg-muted/40 hover:text-foreground"
            :title="t('sessions.composer.insertSuggestion')"
            @mousedown.prevent
            @click="acceptSuggestion"
          >
            <span class="min-w-0 flex-1 truncate">{{ suggestion }}</span>
            <kbd class="rounded border bg-muted px-1.5 py-0.5 text-[10px] font-medium">Tab</kbd>
          </button>
          <span class="sr-only" aria-live="polite">
            {{ suggestion ? t('sessions.composer.suggestionAvailable') : '' }}
          </span>
          <div v-if="attachments.length > 0" class="flex flex-wrap gap-1.5 px-3 pt-2">
            <template v-for="(a, i) in attachments" :key="i">
              <div
                v-if="a.mimeType.startsWith('image/')"
                class="relative group cursor-pointer rounded-md overflow-hidden w-16 h-16 shrink-0"
                :title="a.name"
                @click="openLightbox(imageAttachments.indexOf(a))"
              >
                <img
                  :src="`data:${a.mimeType};base64,${a.content}`"
                  :alt="a.name"
                  class="w-full h-full object-cover"
                />
                <button
                  type="button"
                  class="absolute top-0.5 right-0.5 hidden group-hover:flex items-center justify-center w-5 h-5 rounded-full bg-black/60 text-white hover:bg-black/80 text-xs leading-none"
                  @click.stop="removeAttachment(i)"
                >×</button>
              </div>
              <span
                v-else
                class="flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs"
              >
                {{ a.name }}
                <button
                  type="button"
                  class="text-muted-foreground hover:text-foreground"
                  @click="removeAttachment(i)"
                >×</button>
              </span>
            </template>
          </div>
          <div
            v-if="ac.activeHint.value"
            class="px-4 pt-2.5 -mb-2 font-mono text-xs text-muted-foreground truncate"
          >
            /{{ ac.activeHint.value.name }} <span class="opacity-70">{{ ac.activeHint.value.hint }}</span>
          </div>
          <textarea
            ref="textarea"
            v-model="text"
            :placeholder="placeholder ?? defaultPlaceholder"
            :disabled="disabled"
            class="w-full [field-sizing:content] [min-block-size:calc(1lh+1.75rem)] [max-block-size:min(240px,var(--chat-draft-room,240px))] resize-none overflow-y-auto bg-transparent px-4 py-3.5 text-[15px] leading-relaxed focus:outline-none disabled:opacity-60 font-sans"
            @keydown="onKeyDown"
            @input="syncCaret"
            @click="syncCaret"
            @keyup="syncCaret"
            @select="syncCaret"
            @blur="onComposerBlur"
            @focus="onComposerFocus"
            @paste="handlePaste"
          />
          <div class="flex items-center justify-between gap-2 px-2.5 pb-2 pt-1.5">
            <div class="flex min-w-0 items-center gap-1">
              <HintTooltip :label="t('sessions.composer.attachFiles')">
                <button
                  type="button"
                  class="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors shrink-0"
                  :aria-label="t('sessions.composer.attachFiles')"
                  tabindex="-1"
                  @mousedown.prevent
                  @click="openFilePicker"
                >
                  <Plus :size="16" />
                </button>
              </HintTooltip>
              <HintTooltip :label="t('sessions.composer.commandsAndSkills')" shortcut="/">
                <button
                  type="button"
                  class="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors shrink-0"
                  :aria-label="t('sessions.composer.browseCommands')"
                  tabindex="-1"
                  @mousedown.prevent
                  @click="ac.openAll()"
                >
                  <SquareSlash :size="16" />
                </button>
              </HintTooltip>
              <slot name="notice" />
            </div>
            <div class="ml-auto flex min-w-0 items-center gap-2 composer-narrow:gap-1">
              <slot name="controls" />
              <template v-if="voice && !conversation">
                <span v-if="mic.state.value==='listening'" class="text-xs tabular-nums"
                  ><meter :value="mic.level.value" max="0.25" class="w-12" /> {{ t('sessions.composer.seconds', { count: mic.seconds.value }) }}</span
                >
                <span v-else-if="mic.state.value!=='idle'" class="text-xs">{{ t(`sessions.composer.micState.${mic.state.value}`) }}</span>
                <HintTooltip
                  :label="mic.state.value === 'listening' ? t('sessions.composer.stopDictation') : t('sessions.composer.dictate')"
                  :rows="[{ label: t('sessions.composer.holdToTalk'), shortcut: voice.pushToTalkShortcut }]"
                >
                  <button
                    type="button"
                    class="rounded p-1 hover:bg-muted"
                    :class="{'text-destructive':mic.state.value==='listening'}"
                    :disabled="disabled||mic.state.value==='transcribing'"
                    :aria-label="mic.state.value === 'listening' ? t('sessions.composer.stopDictation') : t('sessions.composer.dictate')"
                    @mousedown.prevent
                    @click="mic.toggle"
                  >
                    <Mic :size="18" />
                  </button>
                </HintTooltip>
              </template>
              <HintTooltip v-if="props.isRunning" :label="t('sessions.composer.stopAgent')">
                <button
                  type="button"
                  class="rounded p-1 text-destructive hover:text-destructive/80 hover:bg-destructive/10 transition-colors"
                  :aria-label="t('sessions.composer.stopAgent')"
                  @mousedown.prevent
                  @click="emit('stop')"
                >
                  <OctagonX :size="20" />
                </button>
              </HintTooltip>
              <HintTooltip v-if="props.isRunning" :rows="runningSendHints">
                <button
                  v-show="text.trim() || attachments.length > 0"
                  type="button"
                  class="flex items-center gap-1 rounded bg-primary px-1.5 py-1 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
                  :aria-label="t('sessions.composer.deliveryAria', { action: deliveryLabel(defaultMidTurnDelivery), shortcut: defaultShortcutLabel, alternative: deliveryLabel(oppositeMidTurnDelivery), alternativeShortcut: oppositeShortcutLabel })"
                  :disabled="disabled || sending"
                  @mousedown.prevent
                  @click="deliverDefault"
                >
                  <SendHorizontal :size="16" />
                  {{ t('sessions.composer.send') }}
                </button>
              </HintTooltip>
              <HintTooltip v-else :label="t('sessions.composer.sendMessage')" shortcut="Enter">
                <button
                  type="button"
                  class="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors disabled:opacity-40 disabled:pointer-events-none"
                  :aria-label="t('sessions.composer.sendMessage')"
                  :disabled="disabled || sending || (!text.trim() && attachments.length === 0)"
                  @mousedown.prevent
                  @click="send"
                >
                  <SendHorizontal :size="20" />
                </button>
              </HintTooltip>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <ImageLightbox
    :images="lightboxImages"
    :initial-index="lightboxIndex"
    :open="lightboxOpen"
    @update:open="lightboxOpen = $event"
  />
</template>
