<script setup lang="ts">
import { ref, watch, nextTick } from 'vue'
import { t } from '@/i18n'
import type { FileSearchResult } from '@shared/ipc-contract'
import type { FileMentionState } from '@/composables/useFileMentions'
import { File, Loader2 } from '@/components/icons/app-icons'

const props = defineProps<{
  results: FileSearchResult[]
  state: FileMentionState
  selectedIndex: number
}>()

const emit = defineEmits<{
  select: [item: FileSearchResult]
}>()

const listRef = ref<HTMLUListElement | null>(null)

function directory(item: FileSearchResult): string {
  return item.path.slice(0, Math.max(0, item.path.length - item.name.length - 1))
}

watch(
  () => props.selectedIndex,
  async (i) => {
    if (i < 0 || !listRef.value) return
    await nextTick()
    const ul = listRef.value
    const item = ul.querySelectorAll('li')[i] as HTMLElement | undefined
    if (!item) return
    const itemTop = item.offsetTop
    const itemBottom = itemTop + item.offsetHeight
    if (itemBottom > ul.scrollTop + ul.clientHeight) {
      ul.scrollTop = itemBottom - ul.clientHeight
    } else if (itemTop < ul.scrollTop) {
      ul.scrollTop = itemTop
    }
  },
)
</script>

<template>
  <div
    class="absolute bottom-full left-0 right-0 mb-1 z-50 rounded-lg border border-popover-border bg-popover shadow-overlay overflow-hidden"
  >
    <ul v-if="results.length > 0" ref="listRef" class="max-h-[min(15rem,var(--chat-list-room,15rem))] overflow-y-auto" role="listbox">
      <li
        v-for="(item, i) in results"
        :key="item.path"
        role="option"
        :aria-selected="i === selectedIndex"
        class="flex items-center h-8 gap-2 px-3 cursor-pointer text-sm transition-colors"
        :class="i === selectedIndex ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/50'"
        :title="item.path"
        @mousedown.prevent="emit('select', item)"
      >
        <File :size="14" class="shrink-0 text-muted-foreground" />
        <span class="shrink-0 max-w-[50%] truncate">{{ item.name }}</span>
        <span class="text-muted-foreground truncate flex-1 text-left text-xs" dir="rtl">
          <bdi>{{ directory(item) }}</bdi>
        </span>
      </li>
    </ul>
    <div v-else class="flex items-center gap-2 h-8 px-3 text-sm text-muted-foreground">
      <template v-if="state === 'loading'">
        <Loader2 :size="14" class="animate-spin" />
        {{ t('sessions.picker.searchingFiles') }}
      </template>
      <template v-else-if="state === 'none'">{{ t('sessions.picker.noResults') }}</template>
      <template v-else>{{ t('sessions.picker.typeToSearch') }}</template>
    </div>
    <div
      class="px-3 py-1.5 border-t border-border/60 text-[10px] text-muted-foreground flex gap-3"
    >
      <span>{{ t('sessions.picker.navigate') }}</span>
      <span>{{ t('sessions.picker.insert') }}</span>
      <span>{{ t('sessions.picker.close') }}</span>
    </div>
  </div>
</template>
