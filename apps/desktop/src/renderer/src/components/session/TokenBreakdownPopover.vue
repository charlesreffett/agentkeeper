<script setup lang="ts">
import { computed } from 'vue'
import { Info } from '@/components/icons/app-icons'
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover'
import { useSessionStore } from '@/stores/sessions'
import { usePricingQuery } from '@/composables/usePricingQuery'
import { useModelsQuery } from '@/composables/useModelsQuery'
import { runtimeOf } from '@shared/runtime-identity'
import { formatCost } from '@/lib/format'
import { formatters, t } from '@/i18n'

const props = defineProps<{
  sessionId: string
  side?: 'top' | 'right' | 'bottom' | 'left'
}>()

const store = useSessionStore()
const { estimateBreakdown } = usePricingQuery(() => runtimeOf(props.sessionId))
const { resolvedLabelFor } = useModelsQuery(() => runtimeOf(props.sessionId), () => store.getSession(props.sessionId)?.harnessId)

const tokenData = computed(() => store.sessionTokens[props.sessionId])
const session = computed(() => store.getSession(props.sessionId))

const hasBreakdown = computed(() => {
  const td = tokenData.value
  return !!td && (td.inputTokens > 0 || td.outputTokens > 0 || td.cacheReadTokens > 0 || td.cacheCreationTokens > 0)
})

// True when per-type costs were recorded at turn time (post-migration rows).
// False for legacy entries — fall back to current-pricing estimates in that case.
const hasStoredCosts = computed(() => {
  const td = tokenData.value
  if (!td) return false
  return (td.inputCostUsd + td.outputCostUsd + td.cacheReadCostUsd + td.cacheCreationCostUsd) > 0
})

const breakdown = computed(() => {
  const td = tokenData.value
  if (!hasBreakdown.value || !td) return null
  if (hasStoredCosts.value) {
    return {
      inputCost: td.inputCostUsd,
      outputCost: td.outputCostUsd,
      cacheReadCost: td.cacheReadCostUsd,
      cacheCreationCost: td.cacheCreationCostUsd,
      total: td.inputCostUsd + td.outputCostUsd + td.cacheReadCostUsd + td.cacheCreationCostUsd,
    }
  }
  const model = session.value?.model
  if (!model) return null
  return estimateBreakdown(td.inputTokens, td.outputTokens, td.cacheReadTokens, td.cacheCreationTokens, model)
})

const totalCost = computed(() => tokenData.value?.costUsd ?? 0)

function fmtTokens(n: number): string {
  return formatters.value.compact(n, n >= 1_000_000 ? 1 : 0)
}

</script>

<template>
  <Popover>
    <PopoverTrigger as-child>
      <button
        class="inline-flex items-center text-muted-foreground/40 hover:text-muted-foreground transition-colors rounded focus-visible:outline-none"
        :title="t('sessions.tokens.breakdownTitle')"
      >
        <Info class="size-2.5" />
      </button>
    </PopoverTrigger>
    <PopoverContent :side="side ?? 'bottom'" class="w-[230px] p-0 text-[11px]">
      <!-- Header -->
      <div class="px-3 pt-2.5 pb-2 border-b border-border/60">
        <div class="font-semibold text-foreground">{{ t('sessions.tokens.title') }}</div>
        <div class="text-[10px] text-muted-foreground/60 mt-0.5">
          {{ resolvedLabelFor(session?.model) }}{{ !hasStoredCosts ? ` · ${t('sessions.tokens.estimated')}` : '' }}
        </div>
      </div>

      <!-- Breakdown rows -->
      <div class="px-3 py-2.5 space-y-1.5">
        <template v-if="breakdown">
          <div class="flex items-center justify-between gap-2">
            <span class="text-muted-foreground">{{ t('sessions.tokens.input') }}</span>
            <div class="flex items-center gap-2 tabular-nums">
              <span class="text-muted-foreground/50">{{ fmtTokens(tokenData!.inputTokens) }}</span>
              <span class="text-foreground w-[52px] text-right">{{ formatCost(breakdown.inputCost) }}</span>
            </div>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-muted-foreground">{{ t('sessions.tokens.output') }}</span>
            <div class="flex items-center gap-2 tabular-nums">
              <span class="text-muted-foreground/50">{{ fmtTokens(tokenData!.outputTokens) }}</span>
              <span class="text-foreground w-[52px] text-right">{{ formatCost(breakdown.outputCost) }}</span>
            </div>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-muted-foreground">{{ t('sessions.tokens.cacheRead') }}</span>
            <div class="flex items-center gap-2 tabular-nums">
              <span class="text-muted-foreground/50">{{ fmtTokens(tokenData!.cacheReadTokens) }}</span>
              <span class="text-foreground w-[52px] text-right">{{ formatCost(breakdown.cacheReadCost) }}</span>
            </div>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-muted-foreground">{{ t('sessions.tokens.cacheWrite') }}</span>
            <div class="flex items-center gap-2 tabular-nums">
              <span class="text-muted-foreground/50">{{ fmtTokens(tokenData!.cacheCreationTokens) }}</span>
              <span class="text-foreground w-[52px] text-right">{{ formatCost(breakdown.cacheCreationCost) }}</span>
            </div>
          </div>
          <div class="border-t border-border/60 pt-1.5 flex items-center justify-between font-medium">
            <span class="text-foreground">{{ t('sessions.tokens.total') }}</span>
            <span class="text-foreground tabular-nums">{{ formatCost(totalCost || breakdown.total) }}</span>
          </div>
        </template>

        <template v-else>
          <div class="text-muted-foreground/50 italic py-0.5">
            {{ t('sessions.tokens.perTypeHint') }}
          </div>
          <div
            v-if="totalCost > 0"
            class="border-t border-border/60 pt-1.5 flex items-center justify-between font-medium"
          >
            <span class="text-foreground">{{ t('sessions.tokens.total') }}</span>
            <span class="text-foreground tabular-nums">{{ formatCost(totalCost) }}</span>
          </div>
        </template>
      </div>
    </PopoverContent>
  </Popover>
</template>
