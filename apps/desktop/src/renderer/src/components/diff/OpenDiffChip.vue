<script setup lang="ts">
import { computed } from 'vue'
import { useDiffTurns } from '@/composables/useDiff'
import { useRightPanelStore } from '@/stores/rightPanel'
import { t } from '@/i18n'
import { findTurnSnapshot } from '@shared/diffs'
const props = defineProps<{ worktree: string; agent: string; startedAt: number | null; endedAt: number | null }>()
const turns = useDiffTurns(() => props.worktree, () => props.endedAt === null || Date.now() - props.endedAt < 60_000)
const store = useRightPanelStore()
const turn = computed(() => findTurnSnapshot(turns.data.value ?? [], props.agent, props.startedAt, props.endedAt))
</script>
<template>
  <button v-if="turn" class="mt-2 rounded-full border px-2 py-1 text-xs text-muted-foreground hover:text-foreground" @click="store.openDiff({ kind: 'turn', agent, turn: turn.turn })">{{ t('shell.diff.open') }}</button>
</template>
