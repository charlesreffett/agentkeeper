<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ContentBlock } from '@shared/ipc-contract'
import { Comark } from '@comark/vue'
import { Brain, ChevronRight } from '@/components/icons/app-icons'
import { transcriptComponents, transcriptPlugins } from '@/lib/comark-config'
import { firstLine } from '@shared/transcript-grouping'
import { formatElapsed } from '@/lib/toolResultText'
import { t } from '@/i18n'

const props = defineProps<{
  block: Extract<ContentBlock, { type: 'thinking' }>
  streaming?: boolean
  /** True while this is the reasoning pass the model is in right now. */
  live?: boolean
  durationMs?: number | null
}>()

const open = ref(false)

const label = computed(() => {
  if (props.live) return t('sessions.thinking.live')
  return props.durationMs && props.durationMs >= 1000 ? t('sessions.thinking.thoughtFor', { duration: formatElapsed(props.durationMs) }) : t('sessions.thinking.thought')
})
const preview = computed(() => firstLine(props.block.thinking))
</script>

<template>
  <div v-if="block.thinking.trim()" class="min-w-0 text-sm">
    <button
      type="button"
      class="group/thought flex w-full min-w-0 items-center gap-1.5 py-0.5 text-left text-muted-foreground hover:text-foreground cursor-pointer select-none"
      :aria-expanded="open"
      @click="open = !open"
    >
      <Brain class="size-3.5 shrink-0" :class="live ? 'animate-pulse' : ''" />
      <span class="shrink-0 text-foreground/80">{{ label }}</span>
      <span v-if="!open && preview" class="truncate min-w-0 text-muted-foreground/70">{{ preview }}</span>
      <ChevronRight
        class="size-3 shrink-0 transition-[transform,opacity] duration-150"
        :class="open ? 'rotate-90 opacity-100' : 'opacity-0 group-hover/thought:opacity-100'"
      />
    </button>
    <div
      v-if="open"
      class="ml-[7px] mt-1 mb-1.5 border-l border-border/60 pl-[13px] text-muted-foreground select-text leading-relaxed prose prose-sm dark:prose-invert max-w-none prose-p:text-muted-foreground"
    >
      <Suspense>
        <Comark :markdown="block.thinking" :plugins="transcriptPlugins" :components="transcriptComponents" :streaming="streaming ?? false" />
        <template #fallback>
          <span class="whitespace-pre-wrap break-words">{{ block.thinking }}</span>
        </template>
      </Suspense>
    </div>
  </div>
</template>
