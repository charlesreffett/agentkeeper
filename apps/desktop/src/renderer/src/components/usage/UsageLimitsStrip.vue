<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { toast } from 'vue-sonner'
import { useHarnessAuth, useHarnessList } from '@/composables/useHarness'
import { queryKeys } from '@/lib/queryKeys'
import { TriangleAlert, RefreshCw } from '@/components/icons/app-icons'
import { formatRelativeTime } from '@/lib/format'
import { formatClock, paceOf, type WindowPace } from '@/lib/usagePace'
import type { HarnessLimitWindow, UsageLimitsEntry } from '../../../../shared/ipc-contract'

const props = defineProps<{ entries: UsageLimitsEntry[]; refreshing: boolean }>()
const emit = defineEmits<{ refresh: [] }>()

const queryClient = useQueryClient()
const { data: harnesses } = useHarnessList()
const { data: auth } = useHarnessAuth()
const signingIn = ref<string | null>(null)

// Same sign-in the Harnesses & Models settings run, offered where the missing
// login is the reason limits can't be shown.
function canSignIn(harnessId: string): boolean {
  const status = auth.value?.find((a) => a.id === harnessId)?.status
  const login = harnesses.value?.find((h) => h.id === harnessId)?.authentication?.login
  return !!login && (status === 'unauthenticated' || status === 'expired')
}

async function signIn(harnessId: string, name: string) {
  signingIn.value = harnessId
  try {
    await window.agentkeeper.harness.authenticate(harnessId)
    await queryClient.invalidateQueries({ queryKey: queryKeys.harness.auth() })
    toast.success(`Signed in to ${name}`)
    emit('refresh')
  } catch (error) {
    toast.error(`Could not sign in to ${name}`, { description: error instanceof Error ? error.message : String(error) })
  } finally {
    signingIn.value = null
  }
}

// Pace and "updated" labels drift with time even when data doesn't change.
const now = ref(Date.now())
const tick = setInterval(() => { now.value = Date.now() }, 30_000)
onBeforeUnmount(() => clearInterval(tick))

const STALE_MS = 15 * 60_000

const cards = computed(() =>
  props.entries.map((e) => ({
    ...e,
    stale: !!e.snapshot && now.value - e.snapshot.capturedAt > STALE_MS,
    rows: (e.snapshot?.windows ?? []).map((w) => ({ w, pace: paceOf(w, now.value) })),
  })),
)

function detail(w: HarnessLimitWindow, pace: WindowPace): string {
  if (pace.status === 'reset') return `Reset ${w.resetsAt ? formatClock(w.resetsAt, now.value) : ''} · no newer reading`
  const parts = [`${Math.round(pace.used)}% used`]
  if (w.resetsAt) parts.push(`resets ${formatClock(w.resetsAt, now.value)}`)
  if (pace.used >= 100) parts.push('limit reached')
  else if (pace.limitAt) parts.push(`at this rate, limit ~${formatClock(pace.limitAt, now.value)}`)
  else if (pace.projected !== null) parts.push(`on pace for ~${Math.round(pace.projected)}%`)
  return parts.join(' · ')
}

const barClass = (p: WindowPace) =>
  p.severity === 'critical' ? 'bg-destructive' : p.severity === 'warning' ? 'bg-warning' : 'bg-foreground/70'
</script>

<template>
  <section aria-labelledby="usage-limits-title" class="flex flex-col gap-3">
    <div class="flex items-center justify-between">
      <h2 id="usage-limits-title" class="text-sm font-medium">Plan limits <span class="font-normal text-muted-foreground">· right now</span></h2>
      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
        :disabled="refreshing"
        @click="$emit('refresh')"
      >
        <RefreshCw class="size-3.5" :class="refreshing ? 'animate-spin' : ''" />
        Refresh limits
      </button>
    </div>
    <div class="grid gap-3 md:grid-cols-2">
      <article v-for="c in cards" :key="c.harnessId" class="flex flex-col gap-3 rounded-lg border border-border p-4" :class="c.stale ? 'opacity-70' : ''">
        <header class="flex items-baseline justify-between gap-2">
          <h3 class="text-sm font-medium">
            {{ c.harnessName }}<span v-if="c.snapshot?.plan" class="font-normal text-muted-foreground"> · {{ c.snapshot.plan }}</span>
          </h3>
          <span class="text-xs text-muted-foreground" aria-live="polite">
            <template v-if="c.refreshing">Reading…</template>
            <template v-else-if="c.snapshot">Updated {{ formatRelativeTime(c.snapshot.capturedAt, now) }}</template>
          </span>
        </header>

        <p v-if="!c.snapshot" class="text-xs text-muted-foreground">Not read yet.</p>
        <div v-else-if="!c.snapshot.available" class="flex items-center justify-between gap-3">
          <p class="text-xs text-muted-foreground">{{ c.snapshot.reason ?? 'Limits unavailable.' }}</p>
          <button
            v-if="canSignIn(c.harnessId)"
            type="button"
            class="shrink-0 rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
            :disabled="signingIn !== null"
            @click="signIn(c.harnessId, c.harnessName)"
          >
            {{ signingIn === c.harnessId ? 'Signing in…' : 'Sign in' }}
          </button>
        </div>

        <ul v-else class="flex flex-col gap-3">
          <li v-for="{ w, pace } in c.rows" :key="w.id" class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="font-medium text-foreground">{{ w.label }}</span>
              <span v-if="pace.status === 'over' && pace.severity !== 'normal'" class="inline-flex items-center gap-1 text-warning">
                <TriangleAlert class="size-3" />Over pace
              </span>
              <span v-else-if="pace.status === 'on'" class="text-muted-foreground">On pace</span>
            </div>
            <div
              class="relative h-2 rounded-full bg-muted"
              role="meter"
              :aria-label="`${c.harnessName} ${w.label}`"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-valuenow="Math.round(Math.min(100, pace.used))"
              :aria-valuetext="detail(w, pace)"
            >
              <div class="h-full rounded-full" :class="barClass(pace)" :style="{ width: `${Math.min(100, pace.used)}%` }" />
              <!-- Where even spending would be by now. -->
              <div
                v-if="pace.elapsed !== null"
                class="absolute -top-0.5 h-3 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
                :style="{ left: `${pace.elapsed * 100}%` }"
                :title="`${Math.round(pace.elapsed * 100)}% of the window has passed`"
              />
            </div>
            <p class="text-xs tabular-nums text-muted-foreground">{{ detail(w, pace) }}</p>
          </li>
        </ul>
      </article>
    </div>
    <p class="text-xs text-muted-foreground">The tick on each bar marks how much of the window has passed; usage left of it is on pace.</p>
  </section>
</template>
