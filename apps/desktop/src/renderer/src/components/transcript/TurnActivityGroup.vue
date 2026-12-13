<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronRight, Loader2 } from '@/components/icons/app-icons'
import { liveNarration, type WorkTurn } from '@shared/transcript-grouping'
import ActivityGroup from './ActivityGroup.vue'
import TextBlock from './TextBlock.vue'
import ThinkingBlock from './ThinkingBlock.vue'
import { formatters, t } from '@/i18n'

const props = defineProps<{
  turn: WorkTurn
  active?: boolean
  liveStartedAt?: number | null
  liveEndedAt?: number | null
  streaming?: boolean
}>()

const expanded = ref(props.active ?? false)
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null
watch(() => props.active, (active) => {
  expanded.value = active ?? false
  if (active && !timer) timer = setInterval(() => { now.value = Date.now() }, 1000)
  else if (!active && timer) { clearInterval(timer); timer = null }
}, { immediate: true })
onBeforeUnmount(() => { if (timer) clearInterval(timer) })

function duration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  return formatters.value.duration(minutes ? { minutes, seconds: seconds % 60 } : { seconds })
}

const elapsed = computed(() => {
  const start = props.liveStartedAt ?? props.turn.startedAt
  const end = props.active ? now.value : (props.liveEndedAt ?? props.turn.endedAt)
  return start && end && end >= start ? duration(end - start) : null
})
const stoppedAfter = computed(() => {
  if (props.active || props.turn.stoppedAt === null) return null
  const start = props.liveStartedAt ?? props.turn.startedAt
  return start && props.turn.stoppedAt >= start ? duration(props.turn.stoppedAt - start) : null
})
const label = computed(() => elapsed.value
  ? t(props.active ? 'sessions.turn.workingFor' : 'sessions.turn.workedFor', { duration: elapsed.value })
  : t(props.active ? 'sessions.turn.working' : 'sessions.turn.worked'))
const narration = computed(() => props.active ? liveNarration(t, props.turn, true) : null)

function isLiveThought(phaseIndex: number, entryIndex: number): boolean {
  if (!props.active) return false
  const phase = props.turn.phases[phaseIndex]!
  return phaseIndex === props.turn.phases.length - 1 && entryIndex === phase.narrative.length - 1 && !phase.groups.length
}
</script>

<template>
  <section class="mb-[15px]">
    <button
      v-if="turn.phases.length || active"
      type="button"
      class="w-full min-w-0 text-left cursor-pointer select-none flex items-center gap-2 border-b border-border/50 py-1.5 text-sm text-muted-foreground hover:text-foreground"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      <Loader2 v-if="active" class="size-3.5 shrink-0 animate-spin" />
      <span class="shrink-0">{{ label }}</span>
      <span v-if="narration" class="truncate min-w-0 text-muted-foreground/70">· {{ narration }}</span>
      <ChevronRight class="size-3.5 shrink-0 transition-transform duration-150" :class="expanded ? 'rotate-90' : ''" />
    </button>
    <div
      class="grid transition-[grid-template-rows,opacity] duration-150 ease-out"
      :class="expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'"
    >
      <div class="overflow-hidden">
        <div class="pt-3 space-y-4">
          <section v-for="(phase, phaseIndex) in turn.phases" :key="phase.id" class="space-y-1.5">
            <template v-for="(entry, index) in phase.narrative" :key="`${entry.event.uuid}-${index}`">
              <ThinkingBlock
                v-if="entry.block.type === 'thinking'"
                :block="entry.block"
                :streaming="streaming"
                :duration-ms="entry.durationMs"
                :live="isLiveThought(phaseIndex, index)"
              />
              <TextBlock v-else :block="entry.block" :streaming="streaming" />
            </template>
            <ActivityGroup
              v-for="group in phase.groups"
              :key="group.id"
              :group="group"
              :active="active && phaseIndex === turn.phases.length - 1"
            />
          </section>
        </div>
      </div>
    </div>
    <p
      v-if="!active && turn.stoppedAt !== null"
      class="flex items-center gap-3 pt-2 text-xs text-muted-foreground select-none"
    >
      <span>{{ stoppedAfter ? t('sessions.turn.stoppedAfter', { duration: stoppedAfter }) : t('sessions.turn.stopped') }}</span>
      <span class="flex-1 border-t border-border/50" />
    </p>
  </section>
</template>
