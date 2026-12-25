<script setup lang="ts">
import { computed } from 'vue'
import { ServerIcon } from '@/components/icons/app-icons'
import { useRuntimesStore } from '@/stores/runtimes'
import { t } from '@/i18n'

/** `of` is any ref on the machine: a session, a project or a scope. */
const props = defineProps<{ of: string | null | undefined }>()

const runtimes = useRuntimesStore()
const machine = computed(() => runtimes.machineOf(props.of))
const offline = computed(() => runtimes.isRefOffline(props.of))
const text = computed(() => (offline.value ? t('shell.machine.offline', { machine: machine.value ?? '' }) : machine.value ?? ''))
</script>

<template>
  <span
    v-if="machine"
    class="inline-flex min-w-0 items-center gap-1 text-[10px] text-muted-foreground"
    :title="text"
    data-testid="machine-label"
    :data-offline="offline || undefined"
  >
    <ServerIcon class="size-3 shrink-0" :class="offline && 'text-warning'" />
    <span class="truncate">{{ text }}</span>
  </span>
</template>
