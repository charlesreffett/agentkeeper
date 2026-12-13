<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronRight, Loader2 } from '@/components/icons/app-icons'
import type { ActivityGroup, ActivityItem } from '@shared/transcript-grouping'
import { activityGroupLabel, isItemRunning } from '@shared/transcript-grouping'
import ToolActivityRow from './ToolActivityRow.vue'
import UnknownBlock from './UnknownBlock.vue'
import { t } from '@/i18n'

const props = defineProps<{ group: ActivityGroup; active?: boolean }>()
const expanded = ref(false)

const running = computed(() => props.group.items.some((item) => isItemRunning(item, props.active ?? false)))
const failedCount = computed(() => props.group.items.filter((item) => item.result?.is_error).length)
const single = computed(() => props.group.items.length === 1 && props.group.items[0]!.block.type === 'tool_use')

function eventLabel(item: ActivityItem): string {
  const text = item.event.content
    .filter((block) => block.type === 'text' || block.type === 'thinking')
    .map((block) => block.type === 'text' ? block.text : block.thinking)
    .join(' ')
    .trim()
  return text || item.event.systemSubtype?.replaceAll('_', ' ') || (item.category === 'agents' ? t('sessions.activity.subAgent') : t('sessions.activity.system'))
}
</script>

<template>
  <ToolActivityRow v-if="single" :item="group.items[0]!" :running="isItemRunning(group.items[0]!, active ?? false)" />

  <div v-else class="text-sm">
    <button
      type="button"
      class="group/activity flex w-full min-w-0 items-center gap-1.5 py-0.5 text-left text-muted-foreground hover:text-foreground cursor-pointer select-none"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      <Loader2 v-if="running" class="size-3 shrink-0 animate-spin" />
      <span class="truncate min-w-0">{{ activityGroupLabel(t, group, active) }}</span>
      <span v-if="failedCount" class="shrink-0 text-xs text-destructive">· {{ t('sessions.activity.failed', {}, failedCount) }}</span>
      <ChevronRight class="size-3 shrink-0 transition-transform duration-150" :class="expanded ? 'rotate-90' : ''" />
    </button>
    <div v-if="expanded" class="ml-1 mt-0.5 border-l border-border/60 pl-3 space-y-0.5">
      <template v-for="item in group.items" :key="item.id">
        <ToolActivityRow v-if="item.block.type === 'tool_use'" :item="item" :running="isItemRunning(item, active ?? false)" />
        <div
          v-else-if="item.category === 'system' || item.category === 'agents'"
          class="py-0.5 text-xs text-muted-foreground whitespace-pre-wrap"
        >{{ eventLabel(item) }}</div>
        <UnknownBlock v-else-if="item.block.type === 'unknown'" :block="item.block" />
      </template>
    </div>
  </div>
</template>
