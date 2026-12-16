<script setup lang="ts">
import { ref, watch, nextTick } from 'vue'
import type { Invocable } from '@shared/ipc-contract'
import { t } from '@/i18n'

const props = defineProps<{
  suggestions: Invocable[]
  selectedIndex: number
}>()

const emit = defineEmits<{
  select: [item: Invocable]
  close: []
}>()

const listRef = ref<HTMLUListElement | null>(null)

function sourceLabel(item: Invocable): string {
  switch (item.source) {
    case 'project': return t('sessions.picker.source.project')
    case 'global': return t('sessions.picker.source.global')
    case 'plugin': return item.pluginName ? t('sessions.picker.source.fromPlugin', { plugin: item.pluginName }) : t('sessions.picker.source.plugin')
    default: return assertNever(item.source)
  }
}

function assertNever(value: never): never {
  throw new Error(`Unknown invocable source: ${String(value)}`) // i18n-ignore: unreachable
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
    <ul ref="listRef" class="max-h-[min(15rem,var(--chat-list-room,15rem))] overflow-y-auto">
      <li
        v-for="(item, i) in suggestions"
        :key="`${item.source}:${item.name}`"
        class="flex items-center h-8 gap-2 px-3 cursor-pointer text-sm transition-colors"
        :class="i === selectedIndex ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/50'"
        :title="item.description"
        @mousedown.prevent="emit('select', item)"
      >
        <span class="font-mono text-xs text-primary shrink-0">/{{ item.name }}</span>
        <span class="text-muted-foreground truncate flex-1">{{ item.description }}</span>
        <span class="shrink-0 max-w-[40%] truncate text-[11px] text-muted-foreground/80">
          {{ t(`sessions.picker.kind.${item.kind}`) }} · {{ sourceLabel(item) }}
        </span>
      </li>
    </ul>
    <div
      class="px-3 py-1.5 border-t border-border/60 text-[10px] text-muted-foreground flex gap-3"
    >
      <span>{{ t('sessions.picker.navigate') }}</span>
      <span>{{ t('sessions.picker.insert') }}</span>
      <span>{{ t('sessions.picker.close') }}</span>
    </div>
  </div>
</template>
