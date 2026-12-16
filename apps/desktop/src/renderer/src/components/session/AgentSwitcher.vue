<script setup lang="ts">
import { computed, ref } from 'vue'
import { PopoverPortal } from 'reka-ui'
import type { Agent } from '@shared/ipc-contract'
import { Check, ChevronDown } from '@/components/icons/app-icons'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { StatusDot } from '@/components/ui/status-dot'
import { HintTooltip } from '@/components/ui/tooltip'
import { agentName } from '@/lib/agentName'
import { agentStatusDot } from '@/lib/sessionDetails'
import { t } from '@/i18n'

const props = defineProps<{ agents: Agent[] }>()
const selectedId = defineModel<string>({ required: true })
const open = ref(false)
const selected = computed(() => props.agents.find(agent => agent.localId === selectedId.value) ?? props.agents[0])

function select(id: string) {
  selectedId.value = id
  open.value = false
}
</script>

<template>
  <Popover v-if="selected" v-model:open="open">
    <PopoverTrigger as-child>
      <HintTooltip :label="t('sessions.context.selectAgent')" side="bottom" :disabled="open">
        <button
          type="button"
          class="flex max-w-40 shrink-0 items-center gap-1.5 rounded border border-border px-1.5 py-0.5 text-[11px] hover:bg-muted"
          :aria-label="t('sessions.context.currentAgent', { name: agentName(selected) })"
        >
          <span class="truncate font-medium">{{ agentName(selected) }}</span>
          <span class="flex shrink-0 items-center gap-0.5">
            <StatusDot v-for="agent in agents" :key="agent.localId" :variant="agentStatusDot(agent.status)" />
          </span>
          <ChevronDown class="size-3 shrink-0 text-muted-foreground" />
        </button>
      </HintTooltip>
    </PopoverTrigger>
    <!-- The browser page only makes way for overlays added to the body. -->
    <PopoverPortal>
      <PopoverContent
        :aria-label="t('sessions.context.selectAgent')"
        :collision-padding="8"
        class="max-h-[var(--reka-popover-content-available-height)] w-72 overflow-y-auto overscroll-contain"
      >
        <button
          v-for="agent in agents"
          :key="agent.localId"
          type="button"
          class="flex w-full items-start gap-2 rounded px-2 py-1.5 text-left hover:bg-muted"
          :aria-current="agent.localId === selected.localId"
          @click="select(agent.localId)"
        >
          <StatusDot :variant="agentStatusDot(agent.status)" class="mt-1.5" />
          <span class="min-w-0 flex-1">
            <span class="flex items-baseline justify-between gap-2 text-xs">
              <span class="truncate font-medium">{{ agentName(agent) }}</span>
              <span class="shrink-0 text-[11px] text-muted-foreground">{{ t(`sessions.status.${agent.status}`) }}</span>
            </span>
            <span v-if="agent.initialPrompt" class="block truncate text-[11px] text-muted-foreground">{{ agent.initialPrompt }}</span>
          </span>
          <Check class="mt-0.5 size-3.5 shrink-0 text-primary" :class="agent.localId !== selected.localId && 'invisible'" />
        </button>
      </PopoverContent>
    </PopoverPortal>
  </Popover>
</template>
