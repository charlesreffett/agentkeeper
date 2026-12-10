<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { Copy, ExternalLink } from '@/components/icons/app-icons'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import UsageShareBar, { type ShareSegment } from '@/components/usage/UsageShareBar.vue'
import { useUsageModelDetail } from '@/composables/useUsage'
import { formatPercent, formatTokens, formatUsd, USAGE_COST_LABEL, USAGE_COST_EXPLANATION } from '@/lib/usageFormat'
import { formatRelativeTime } from '@/lib/format'
import type { UsageModelDetailRequest, UsageSessionRow, UsageTotals } from '../../../../shared/ipc-contract'

const props = defineProps<{
  request: UsageModelDetailRequest | null
  harnessName: string
  rangeLabel: string
}>()
const emit = defineEmits<{ close: [] }>()

const router = useRouter()
const { data: detail, isPending } = useUsageModelDetail(() => props.request)

const cacheHit = (t: UsageTotals) => {
  const input = t.uncachedInput + t.cacheRead + t.cacheWrite
  return input > 0 ? t.cacheRead / input : null
}

const stats = computed(() => {
  const t = detail.value?.totals
  if (!t) return []
  const priced = t.processedTokens - t.unpricedTokens
  const perM = priced > 0 && t.costUsd > 0 ? (t.costUsd / priced) * 1_000_000 : null
  const hit = cacheHit(t)
  return [
    { label: USAGE_COST_LABEL, value: t.costUsd === 0 && t.unpricedTokens > 0 ? 'Unpriced' : formatUsd(t.costUsd) },
    { label: 'Processed tokens', value: formatTokens(t.processedTokens) },
    { label: 'Effective $ / 1M tokens', value: perM === null ? '—' : formatUsd(perM) },
    { label: 'Cache hit rate', value: hit === null ? '—' : formatPercent(hit) },
    { label: 'Requests', value: t.requests.toLocaleString() },
    { label: 'Output tokens', value: formatTokens(t.output) },
  ]
})

const typeSegments = computed<ShareSegment[]>(() => {
  const d = detail.value
  if (!d) return []
  const c = d.costByType
  const t = d.totals
  const values = c
    ? [c.input, c.cacheRead, c.cacheWrite, c.output]
    : [t.uncachedInput, t.cacheRead, t.cacheWrite, t.output]
  const detailOf = (v: number) => (c ? formatUsd(v) : formatTokens(v))
  return ['Input', 'Cache read', 'Cache write', 'Output'].map((label, i) => ({
    key: label,
    label,
    value: values[i]!,
    color: ['var(--usage-ink-60)', 'var(--usage-ink-30)', 'var(--usage-ink-80)', 'var(--usage-ink-100)'][i]!,
    detail: detailOf(values[i]!),
  }))
})

function sessionName(s: UsageSessionRow): string {
  if (s.title) return s.title
  const path = s.cwd ?? s.projectKey
  return path ? path.split('/').filter(Boolean).pop() ?? path : s.sessionId.slice(0, 8)
}

function resumeCommand(s: UsageSessionRow): string {
  const cli = s.harnessId === 'codex' ? `codex resume ${s.sessionId}` : `claude --resume ${s.sessionId}`
  return s.cwd ? `cd ${JSON.stringify(s.cwd)} && ${cli}` : cli
}

async function copyResume(s: UsageSessionRow) {
  try {
    await navigator.clipboard.writeText(resumeCommand(s))
    toast.success('Resume command copied')
  } catch {
    toast.error('Could not copy to the clipboard')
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

          <p class="text-xs text-muted-foreground">{{ USAGE_COST_EXPLANATION }}</p>

          <UsageShareBar :label="detail.costByType ? 'Cost by token type' : 'Tokens by type (no published price)'" :segments="typeSegments" />

          <section v-if="detail.topProjects.length" aria-labelledby="usage-detail-projects" class="space-y-2">
            <h3 id="usage-detail-projects" class="text-xs font-medium text-muted-foreground">Top projects</h3>
            <ul class="divide-y divide-border rounded-md border border-border text-sm">
              <li v-for="p in detail.topProjects" :key="p.key" class="flex items-center justify-between gap-3 px-3 py-2">
                <span class="min-w-0 truncate" :title="p.key">{{ p.label }}</span>
                <span class="shrink-0 tabular-nums text-muted-foreground">
                  <span class="text-foreground">{{ formatUsd(p.totals.costUsd) }}</span> · {{ formatTokens(p.totals.processedTokens) }}
                </span>
              </li>
            </ul>
          </section>

          <section aria-labelledby="usage-detail-sessions" class="space-y-2">
            <h3 id="usage-detail-sessions" class="text-xs font-medium text-muted-foreground">
              Sessions using this model <span class="font-normal">· session totals, most costly first</span>
            </h3>
            <p v-if="!detail.sessions.length" class="text-sm text-muted-foreground">No sessions in this period.</p>
            <ul v-else class="divide-y divide-border rounded-md border border-border">
              <li v-for="s in detail.sessions" :key="`${s.harnessId}:${s.sessionId}`" class="flex items-center gap-3 px-3 py-2">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate text-sm" :title="s.cwd ?? undefined">{{ sessionName(s) }}</span>
                    <span v-if="s.source === 'external'" class="shrink-0 rounded border border-border px-1 text-[10px] text-muted-foreground">outside</span>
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
                  <ExternalLink class="size-3.5" />Open
                </button>
                <button
                  v-else
                  type="button"
                  class="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                  :title="resumeCommand(s)"
                  @click="copyResume(s)"
                >
                  <Copy class="size-3.5" />Resume command
                </button>
              </li>
            </ul>
            <p v-if="detail.moreSessions" class="text-xs text-muted-foreground">
              {{ detail.moreSessions }} more {{ detail.moreSessions === 1 ? 'session' : 'sessions' }} with smaller totals.
            </p>
          </section>
        </template>
      </div>
    </SheetContent>
  </Sheet>
</template>
