<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Pencil, X, Zap } from '@/components/icons/app-icons'
import { useSessionStore } from '@/stores/sessions'
import { useHarnessCapabilities } from '@/composables/useHarnessCapabilities'
import { useHarnessList } from '@/composables/useHarness'
import type { QueuedMessage } from '@shared/ipc-contract'

const props = defineProps<{
  sessionId: string
  harnessId?: string | null
}>()

const store = useSessionStore()
const { capabilities } = useHarnessCapabilities()
const { data: harnesses } = useHarnessList()

const messages = computed(() => store.queuedFor(props.sessionId))
const hasHeld = computed(() => messages.value.some((m) => m.state === 'held'))

watch(() => props.sessionId, (id) => { void store.loadQueued(id) }, { immediate: true })

const pendingLabel = computed(() => {
  if (capabilities(props.harnessId ?? undefined)?.inputDelivery !== 'next-step') return 'Sends after this turn'
  const name = harnesses.value?.find((h) => h.id === props.harnessId)?.name ?? 'The agent'
  return `${name} sees this at its next step`
})

function label(message: QueuedMessage): string {
  return message.state === 'held' ? 'Held — goes out with your next message' : pendingLabel.value
}

const editingId = ref<string | null>(null)
const editText = ref('')
const editor = ref<HTMLTextAreaElement[] | null>(null)
const busyId = ref<string | null>(null)
const error = ref<string | null>(null)

// A row being edited can be delivered underneath the user; drop the editor
// rather than saving into a message that no longer exists.
watch(messages, (list) => {
  if (editingId.value && !list.some((m) => m.id === editingId.value)) {
    editingId.value = null
    error.value = 'That message was delivered before your edit was saved.'
  }
})

function startEdit(message: QueuedMessage) {
  error.value = null
  editingId.value = message.id
  editText.value = message.text
  void nextTick(() => {
    const el = editor.value?.[0]
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  })
}

async function run(id: string, action: () => Promise<void>) {
  busyId.value = id
  error.value = null
  try {
    await action()
  } catch (err) {
    error.value = err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)
  } finally {
    busyId.value = null
  }
}

async function saveEdit(message: QueuedMessage) {
  const text = editText.value.trim()
  if (!text && message.attachmentNames.length === 0) return
  if (text === message.text) {
    editingId.value = null
    return
  }
  await run(message.id, () => store.updateQueued(message.id, text))
  if (!error.value) editingId.value = null
}

function onEditKeyDown(event: KeyboardEvent, message: QueuedMessage) {
  if (event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    editingId.value = null
  } else if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    void saveEdit(message)
  }
}

function sendNow() {
  void run('send-now', () => store.sendQueuedNow(props.sessionId))
}
</script>

<template>
  <div v-if="messages.length > 0 || error" class="mx-3 mb-2 space-y-1" aria-label="Queued messages">
    <div
      v-for="message in messages"
      :key="message.id"
      class="group flex items-start gap-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-1.5 text-sm"
    >
      <div class="min-w-0 flex-1">
        <textarea
          v-if="editingId === message.id"
          ref="editor"
          v-model="editText"
          rows="1"
          class="w-full [field-sizing:content] [max-block-size:160px] resize-none rounded border border-border bg-background px-2 py-1 text-sm focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          aria-label="Edit queued message"
          @keydown="onEditKeyDown($event, message)"
        />
        <p v-else class="truncate text-foreground/90" :title="message.text">
          {{ message.text || message.attachmentNames.join(', ') }}
        </p>
        <p class="mt-0.5 text-xs text-muted-foreground">
          {{ label(message) }}
          <template v-if="message.attachmentNames.length">
            · {{ message.attachmentNames.length }} {{ message.attachmentNames.length === 1 ? 'attachment' : 'attachments' }}
          </template>
          <template v-if="editingId === message.id"> · Enter to save, Esc to cancel</template>
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-0.5 pt-0.5">
        <button
          v-if="editingId !== message.id"
          type="button"
          class="flex min-h-7 items-center gap-1 rounded-md border border-input bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          title="Steer with this message"
          :aria-label="`Steer with queued message: ${message.text || message.attachmentNames.join(', ')}`"
          :disabled="busyId === message.id"
          @click="run(message.id, () => store.steerQueued(message.id))"
        >
          <Zap :size="14" />
          Steer
        </button>
        <button
          v-if="editingId !== message.id"
          type="button"
          class="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          title="Edit queued message"
          aria-label="Edit queued message"
          :disabled="busyId === message.id"
          @click="startEdit(message)"
        >
          <Pencil :size="14" />
        </button>
        <button
          type="button"
          class="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          title="Remove from queue"
          aria-label="Remove from queue"
          :disabled="busyId === message.id"
          @click="run(message.id, () => store.removeQueued(message.id))"
        >
          <X :size="14" />
        </button>
      </div>
    </div>
    <div v-if="hasHeld || error" class="flex items-center gap-3 px-1 text-xs">
      <span v-if="error" class="min-w-0 flex-1 truncate text-destructive" role="alert">{{ error }}</span>
      <span v-else class="flex-1" />
      <button
        v-if="hasHeld"
        type="button"
        class="rounded px-2 py-0.5 font-medium text-foreground hover:bg-muted disabled:opacity-40"
        :disabled="busyId === 'send-now'"
        @click="sendNow"
      >
        Send now
      </button>
    </div>
  </div>
</template>
