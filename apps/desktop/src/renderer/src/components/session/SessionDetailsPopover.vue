<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { PopoverPortal } from 'reka-ui'
import type { Plan } from '@shared/ipc-contract'
import { Info, X } from '@/components/icons/app-icons'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { HintTooltip } from '@/components/ui/tooltip'
import { isMacPlatform } from '@/lib/shortcutKeys'
import { isPlanInterrupted, reconnectableAgents } from '@/lib/sessionDetails'
import type { LiveSession } from '@/stores/sessions'
import { useTerminalStore } from '@/stores/terminalStore'
import SessionDetails from './SessionDetails.vue'
import { t } from '@/i18n'

const props = defineProps<{ session: LiveSession; agentId: string; plan: Plan | null }>()
const terminalStore = useTerminalStore()
const open = ref(false)

const needsAttention = computed(() =>
  isPlanInterrupted(props.plan, props.session.status)
  || reconnectableAgents(props.session.agents, props.session.agencyId).length > 0)

watch(() => props.session.localId, () => { open.value = false })

function onKeydown(event: KeyboardEvent) {
  const modifier = isMacPlatform ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (!modifier || event.shiftKey || event.altKey || event.repeat || event.key.toLowerCase() !== 'i') return
  // Ctrl+I is Tab in a terminal.
  if (event.defaultPrevented || terminalStore.focused) return
  event.preventDefault()
  open.value = !open.value
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <HintTooltip :label="t('sessions.context.title')" shortcut="Mod+I" side="bottom" :disabled="open">
        <button
          type="button"
          class="relative rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground"
          :aria-label="needsAttention ? t('sessions.context.attention') : t('sessions.context.title')"
        >
          <Info class="size-3.5" />
          <span v-if="needsAttention" class="absolute right-0 top-0 size-1.5 rounded-full bg-destructive" aria-hidden="true" />
        </button>
      </HintTooltip>
    </PopoverTrigger>
    <!-- The browser page only makes way for overlays added to the body. -->
    <PopoverPortal>
      <PopoverContent
        :aria-label="t('sessions.context.title')"
        :collision-padding="8"
        class="flex max-h-[var(--reka-popover-content-available-height)] w-80 flex-col p-0"
      >
        <div class="flex shrink-0 items-center justify-between border-b border-border/60 py-1.5 pl-3 pr-1.5">
          <h2 class="text-xs font-semibold">{{ t('sessions.context.title') }}</h2>
          <button
            type="button"
            class="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            :aria-label="t('common.action.close')"
            @click="open = false"
          >
            <X class="size-3.5" />
          </button>
        </div>
        <SessionDetails
          class="min-h-0 overflow-y-auto overscroll-contain"
          :session="session"
          :agent-id="agentId"
          :plan="plan"
          @navigate="open = false"
        />
      </PopoverContent>
    </PopoverPortal>
  </Popover>
</template>
