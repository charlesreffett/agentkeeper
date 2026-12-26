<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Hourglass } from '@/components/icons/app-icons'
import { formatClock } from '@/lib/usagePace'
import { dismissSessionError } from '@/composables/useAttentionInbox'
import { ipcErrorMessage } from '@/lib/ipcError'
import { useSessionStore } from '@/stores/sessions'
import type { UsageLimitHold } from '@shared/ipc-contract'
import { formatters, t } from '@/i18n'

const props = defineProps<{
  holds: UsageLimitHold[]
  /** The harness's own limit message, shown as detail. */
  detail?: string | null
  /** Agency sessions label each held agent; solo sessions pass nothing. */
  agentLabel?: (agentLocalId: string) => string | null
}>()

const store = useSessionStore()
const busy = ref<string | null>(null)

const now = ref(Date.now())
const ticker = setInterval(() => { now.value = Date.now() }, 30_000)
onBeforeUnmount(() => clearInterval(ticker))

function countdown(ms: number): string {
  const minutes = Math.max(1, Math.round((ms - now.value) / 60_000))
  const hours = Math.floor(minutes / 60)
  const parts = minutes < 60 ? { minutes } : hours < 48 ? { hours, minutes: minutes % 60 } : { days: Math.round(hours / 24) }
  return t('sessions.usageLimit.inDuration', { duration: formatters.value.duration(parts) })
}

function resetLine(hold: UsageLimitHold): string {
  if (hold.resetsAt === null) return t('sessions.usageLimit.resetUnknown')
  const params = { time: formatClock(hold.resetsAt, now.value), countdown: countdown(hold.resetsAt) }
  return hold.windowLabel ? t('sessions.usageLimit.windowResets', { window: hold.windowLabel, ...params }) : t('sessions.usageLimit.resets', params)
}

function autoLabel(hold: UsageLimitHold): string {
  return hold.resetsAt === null
    ? t('sessions.usageLimit.retryEvery15')
    : t('sessions.usageLimit.continueOnReset')
}

async function toggle(hold: UsageLimitHold, enabled: boolean) {
  busy.value = hold.agentLocalId
  try {
    await store.setUsageLimitAutoContinue(hold.agentLocalId, enabled)
  } catch (err) {
    toast.error(t('sessions.usageLimit.autoContinueFailed'), { description: err instanceof Error ? err.message : String(err) })
  } finally {
    busy.value = null
  }
}

async function continueNow(hold: UsageLimitHold) {
  busy.value = hold.agentLocalId
  try {
    await store.continueAfterUsageLimit(hold.agentLocalId)
  } catch (err) {
    toast.error(t('sessions.usageLimit.continueFailed'), { description: err instanceof Error ? err.message : String(err) })
  } finally {
    busy.value = null
  }
}

async function dismiss(hold: UsageLimitHold) {
  busy.value = hold.agentLocalId
  try {
    await dismissSessionError(hold.sessionId, hold.agentLocalId)
  } catch (err) {
    toast.error(t('sessions.stopped.dismissFailed'), { description: ipcErrorMessage(err) })
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <div class="rounded-md border border-amber-500/40 bg-amber-500/5 p-4 text-sm">
    <div class="flex items-start gap-3">
      <Hourglass class="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
      <div class="min-w-0 flex-1 space-y-3">
        <div>
          <p class="font-medium text-foreground">{{ holds.some(h => h.uncertain) ? t('sessions.usageLimit.checkInterrupted') : t('sessions.usageLimit.reached') }}</p>
          <p v-if="detail" class="mt-0.5 text-xs text-muted-foreground break-words">{{ detail }}</p>
        </div>
        <div
          v-for="hold in props.holds"
          :key="hold.agentLocalId"
          class="flex flex-wrap items-center gap-x-4 gap-y-2"
        >
          <div class="min-w-0 flex-1 space-y-1.5">
            <p class="text-foreground">
              <span v-if="agentLabel?.(hold.agentLocalId)" class="font-medium">{{ agentLabel(hold.agentLocalId) }} · </span>
              {{ hold.uncertain ? t('sessions.usageLimit.deliveryUncertain') : resetLine(hold) }}
            </p>
            <label v-if="!hold.uncertain" class="flex items-center gap-2 text-muted-foreground cursor-pointer select-none">
              <Checkbox
                :model-value="hold.autoContinue"
                :disabled="busy === hold.agentLocalId"
                @update:model-value="toggle(hold, $event === true)"
              />
              <span>{{ autoLabel(hold) }}</span>
              <span v-if="hold.autoContinue && hold.nextAttemptAt" class="text-xs">
                · {{ t('sessions.usageLimit.nextTry', { time: formatClock(hold.nextAttemptAt, now) }) }}
              </span>
            </label>
          </div>
          <slot :agent-id="hold.agentLocalId" />
          <Button
            size="sm"
            variant="outline"
            :disabled="busy === hold.agentLocalId"
            @click="continueNow(hold)"
          >
            {{ t('sessions.usageLimit.continueNow') }}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            :disabled="busy === hold.agentLocalId"
            :title="t('sessions.stopped.dismissHint')"
            @click="dismiss(hold)"
          >
            {{ t('sessions.stopped.dismiss') }}
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>
