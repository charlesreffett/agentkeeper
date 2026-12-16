<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, triggerRef, watch } from 'vue'
import { VList, type VListHandle } from 'virtua/vue'
import { useFileContent } from '@/composables/useFileContent'
import { highlightLines, type Token } from '@/lib/highlighter'
import type { FileTab } from '@/lib/sessionRail'
import { useRightPanelStore } from '@/stores/rightPanel'
import { t } from '@/i18n'

const props = defineProps<{ root: string; file: FileTab }>()
const store = useRightPanelStore()
const content = useFileContent(() => props.root, () => props.file.path)
watch(() => store.activeTab === props.file.id, (shown) => { if (shown) void content.refetch() })

const MAX_HIGHLIGHTED_LINES = 20_000
/** Laying out one enormous line, as in a minified bundle, would freeze the app. */
const MAX_LINE_CHARS = 5_000

const text = computed(() => (content.data.value?.kind === 'text' ? content.data.value.text : ''))
const lines = computed(() => {
  if (!text.value) return []
  const all = text.value.split(/\r?\n/)
  if (all.at(-1) === '') all.pop()
  return all.map((line) => (line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line))
})

const tokens = shallowRef<Array<Token[] | undefined>>([])
let unmounted = false
onBeforeUnmount(() => { unmounted = true })
watch(lines, async (value, previous) => {
  // Lines an edit left alone keep their colors until the new ones are ready.
  const known = new Map(previous?.map((line, index) => [line, tokens.value[index]]))
  tokens.value = value.map((line) => known.get(line))
  if (value.length > MAX_HIGHLIGHTED_LINES) return
  let index = 0
  for await (const chunk of highlightLines(value, props.file.path)) {
    if (unmounted || lines.value !== value) return
    for (const line of chunk) tokens.value[index++] = line
    triggerRef(tokens)
  }
}, { immediate: true })

const list = ref<VListHandle>()
const pendingLine = ref<number>()
// Every time a link is followed the tab is a new object, even for the same line.
watch(() => props.file, (file) => { pendingLine.value = file.line }, { immediate: true })
watch([pendingLine, lines], async ([line, loaded]) => {
  if (!line || !loaded.length) return
  pendingLine.value = undefined
  await nextTick()
  list.value?.scrollToIndex(Math.min(line, loaded.length) - 1, { align: 'center' })
}, { immediate: true, flush: 'post' })
</script>

<template>
  <section class="flex h-full min-h-0 flex-col text-xs" :aria-label="file.path">
    <p class="truncate border-b px-3 pb-2 font-mono text-muted-foreground" :title="file.path">{{ file.path }}</p>
    <p v-if="content.isPending.value" class="p-3 text-muted-foreground">{{ t('shell.file.loading') }}</p>
    <p v-else-if="content.error.value" class="p-3 text-destructive" role="alert">{{ content.error.value.message }}</p>
    <p v-else-if="content.data.value?.kind === 'missing'" class="break-words p-3 text-muted-foreground">{{ t('shell.file.missing', { path: file.path }) }}</p>
    <p v-else-if="content.data.value?.kind === 'binary'" class="p-3 text-muted-foreground">{{ t('shell.diff.binary') }}</p>
    <p v-else-if="!lines.length" class="p-3 text-muted-foreground">{{ t('shell.file.empty') }}</p>
    <template v-else>
      <p v-if="content.data.value?.kind === 'text' && content.data.value.truncated" class="border-b px-3 py-2 text-warning">{{ t('shell.file.truncated') }}</p>
      <VList ref="list" :data="lines" class="min-h-0 flex-1">
        <template #default="{ item, index }">
          <div class="flex min-h-5 font-mono leading-5" :class="index + 1 === file.line && 'bg-primary/15'" :data-line="index + 1" :aria-current="index + 1 === file.line || undefined">
            <span class="w-12 shrink-0 select-none pr-3 text-right tabular-nums text-muted-foreground/60">{{ index + 1 }}</span>
            <code class="min-w-0 flex-1 select-text whitespace-pre-wrap break-words pr-3"><template v-if="tokens[index]"><span v-for="(token, i) in tokens[index]" :key="i" :style="{ color: token.color }">{{ token.content }}</span></template><template v-else>{{ item }}</template></code>
          </div>
        </template>
      </VList>
    </template>
  </section>
</template>
