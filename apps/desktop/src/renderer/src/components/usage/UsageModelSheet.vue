<script setup lang="ts">
import { t, formatters } from '@/i18n'
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { Copy, ExternalLink } from '@/components/icons/app-icons'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import UsageShareBar, { type ShareSegment } from '@/components/usage/UsageShareBar.vue'
import { useUsageModelDetail } from '@/composables/useUsage'
import { formatPercent, formatTokens, formatUsd } from '@/lib/usageFormat'
import { formatRelativeTime } from '@/lib/format'
import MachineLabel from '@/components/MachineLabel.vue'
import { displayPath, rawOf } from '@shared/runtime-identity'
import type { UsageModelDetailRequest, UsageSessionRow, UsageTotals } from '../../../../shared/ipc-contract'

const props = defineProps<{
  request: UsageModelDetailRequest | null
  harnessName: string
  rangeLabel: string
}>()
const emit = defineEmits<{ close: [] }>()

const router = useRouter()
const { data: detail, isPending } = useUsageModelDetail(() => props.request)

const cacheHit = (total: UsageTotals) => {
  const input = total.uncachedInput + total.cacheRead + total.cacheWrite
  return input > 0 ? total.cacheRead / input : null
}

const stats = computed(() => {
  const total = detail.value?.totals
  if (!total) return []
  const priced = total.processedTokens - total.unpricedTokens
  const perM = priced > 0 && total.costUsd > 0 ? (total.costUsd / priced) * 1_000_000 : null
  const hit = cacheHit(total)
  return [
    { label: t('usage.cost.label'), value: total.costUsd === 0 && total.unpricedTokens > 0 ? t('usage.model.unpriced') : formatUsd(total.costUsd) },
    { label: t('usage.model.processedTokens'), value: formatTokens(total.processedTokens) },
    { label: t('usage.model.effective1MTokens'), value: perM === null ? '—' : formatUsd(perM) },
    { label: t('usage.model.cacheHitRate'), value: hit === null ? '—' : formatPercent(hit) },
    { label: t('usage.model.requests'), value: formatters.value.number(total.requests) },
    { label: t('usage.model.outputTokens'), value: formatTokens(total.output) },
  ]
})

const typeSegments = computed<ShareSegment[]>(() => {
  const d = detail.value
  if (!d) return []
  const c = d.costByType
  const total = d.totals
  const values = c
    ? [c.input, c.cacheRead, c.cacheWrite, c.output]
    : [total.uncachedInput, total.cacheRead, total.cacheWrite, total.output]
  const detailOf = (v: number) => (c ? formatUsd(v) : formatTokens(v))
  return (['input', 'cacheRead', 'cacheWrite', 'output'] as const).map((key, i) => ({
    key,
    label: t(`usage.model.${key}`),
    value: values[i]!,
    color: ['var(--usage-ink-60)', 'var(--usage-ink-30)', 'var(--usage-ink-80)', 'var(--usage-ink-100)'][i]!,
    detail: detailOf(values[i]!),
  }))
})

function sessionName(s: UsageSessionRow): string {
  if (s.title) return s.title
  const path = displayPath(s.cwd ?? s.projectKey)
  return path ? path.split('/').filter(Boolean).pop() ?? path : rawOf(s.sessionId).slice(0, 8)
}

function resumeCommand(s: UsageSessionRow): string {
  const id = rawOf(s.sessionId)
  const cli = s.harnessId === 'codex' ? `codex resume ${id}` : `claude --resume ${id}` // i18n-ignore: command line
  return s.cwd ? `cd ${JSON.stringify(displayPath(s.cwd))} && ${cli}` : cli // i18n-ignore: command line
}

async function copyResume(s: UsageSessionRow) {
  try {
    await navigator.clipboard.writeText(resumeCommand(s))
    toast.success(t('usage.model.resumeCommandCopied'))
  } catch {
    toast.error(t('usage.model.couldNotCopyToTheClipboard'))
  }
}

function open(s: UsageSessionRow) {
  if (!s.localSessionId) return
  emit('close')
  void router.push(`/sessions/${s.localSessionId}`)
}
</script>

<template>
  <Sheet :open="request !== null" @update:open="(v) => { if (!v) emit('close') }">
    <SheetContent side="right" class="usage-root flex w-[32rem] max-w-full flex-col gap-0 p-0 sm:max-w-[32rem]">
      <SheetHeader class="border-b border-border p-5">
        <SheetTitle class="font-mono text-base">{{ request?.model }}</SheetTitle>
        <SheetDescription>{{ harnessName }} · {{ rangeLabel }}</SheetDescription>
      </SheetHeader>

      <div class="flex-1 space-y-6 overflow-y-auto p-5">
        <template v-if="isPending">
          <Skeleton class="h-24 w-full" /><Skeleton class="h-40 w-full" />
        </template>

        <template v-else-if="detail">
          <dl class="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border">
            <div v-for="s in stats" :key="s.label" class="bg-background p-3">
              <dt class="text-xs text-muted-foreground">{{ s.label }}</dt>
              <dd class="mt-0.5 text-lg font-semibold tabular-nums">{{ s.value }}</dd>
            </div>
          </dl>

          <p class="text-xs text-muted-foreground">{{ t('usage.cost.explanation') }}</p>

          <UsageShareBar :label="detail.costByType ? t('usage.model.costByTokenType') : t('usage.model.tokensByTypeNoPublishedPrice')" :segments="typeSegments" />

          <section v-if="detail.topProjects.length" aria-labelledby="usage-detail-projects" class="space-y-2">
            <h3 id="usage-detail-projects" class="text-xs font-medium text-muted-foreground">{{ t('usage.model.topProjects') }}</h3>
            <ul class="divide-y divide-border rounded-md border border-border text-sm">
              <li v-for="p in detail.topProjects" :key="p.key" class="flex items-center justify-between gap-3 px-3 py-2">
                <span class="min-w-0 truncate" :title="displayPath(p.key)">{{ p.label }}</span>
                <span class="shrink-0 tabular-nums text-muted-foreground">
                  <span class="text-foreground">{{ formatUsd(p.totals.costUsd) }}</span> · {{ formatTokens(p.totals.processedTokens) }}
                </span>
              </li>
            </ul>
          </section>

          <section aria-labelledby="usage-detail-sessions" class="space-y-2">
            <h3 id="usage-detail-sessions" class="text-xs font-medium text-muted-foreground">
              {{ t('usage.model.sessionsUsingThisModel') }} <span class="font-normal">{{ t('usage.model.sessionTotalsMostCostlyFirst') }}</span>
            </h3>
            <p v-if="!detail.sessions.length" class="text-sm text-muted-foreground">{{ t('usage.model.noSessionsInThisPeriod') }}</p>
            <ul v-else class="divide-y divide-border rounded-md border border-border">
              <li v-for="s in detail.sessions" :key="`${s.harnessId}:${s.sessionId}`" class="flex items-center gap-3 px-3 py-2">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate text-sm" :title="displayPath(s.cwd) || undefined">{{ sessionName(s) }}</span>
                    <MachineLabel :of="s.sessionId" class="shrink-0" />
                    <span v-if="s.source === 'external'" class="shrink-0 rounded border border-border px-1 text-[10px] text-muted-foreground">{{ t('usage.model.outside') }}</span>
                  </div>
                  <div class="text-xs tabular-nums text-muted-foreground">
                    {{ formatRelativeTime(s.lastTs) }} · {{ formatUsd(s.totals.costUsd) }} · {{ formatTokens(s.totals.processedTokens) }}
                  </div>
                </div>
                <button
                  v-if="s.localSessionId"
                  type="button"
                  class="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                  @click="open(s)"
                >
                  <ExternalLink class="size-3.5" />{{ t('usage.model.open') }}
                </button>
                <button
                  v-else
                  type="button"
                  class="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                  :title="resumeCommand(s)"
                  @click="copyResume(s)"
                >
                  <Copy class="size-3.5" />{{ t('usage.model.resumeCommand') }}
                </button>
              </li>
            </ul>
            <p v-if="detail.moreSessions" class="text-xs text-muted-foreground">
              {{ t('usage.model.moreSessions', { count: formatters.number(detail.moreSessions) }, detail.moreSessions) }}
            </p>
          </section>
        </template>
      </div>
    </SheetContent>
  </Sheet>
</template>
