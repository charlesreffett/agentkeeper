<script setup lang="ts">
// Bundled: app-icons are fetched on first use, and this shows when the network may be down.
import { Check, Circle, X } from 'lucide-vue-next'
import { runtimeFailureText } from '@/lib/runtimeFailure'
import type { ConnectionProblem, ConnectionStep, RuntimeInfo } from '@shared/ipc-contract'
import { t } from '@/i18n'

defineProps<{ runtime: RuntimeInfo; problems: ConnectionProblem[] }>()

const LABELS = {
  reach: 'settings.runtime.problems.steps.reach',
  verify: 'settings.runtime.problems.steps.verify',
  'sign-in': 'settings.runtime.problems.steps.signIn',
  start: 'settings.runtime.problems.steps.start',
  handshake: 'settings.runtime.problems.steps.handshake',
} as const satisfies Record<ConnectionStep, string>
const ORDER = Object.keys(LABELS) as ConnectionStep[]
const LOOK = {
  done: { icon: Check, class: 'text-muted-foreground' },
  failed: { icon: X, class: 'font-medium text-destructive' },
  pending: { icon: Circle, class: 'text-muted-foreground/60' },
} as const

const isLink = ({ target }: ConnectionProblem) => target.startsWith('https://')

function steps(problem: ConnectionProblem) {
  const order = ORDER.filter((step) => step !== 'start' || !isLink(problem))
  const stopped = order.indexOf(problem.step!)
  return stopped === -1 ? [] : order.map((step, i) => ({ step, state: i < stopped ? 'done' as const : i === stopped ? 'failed' as const : 'pending' as const }))
}

function advice(problem: ConnectionProblem): string | null {
  if (problem.failure) return runtimeFailureText(problem.failure, isLink(problem) ? 'https' : 'ssh')
  switch (problem.step) {
    case 'reach': return isLink(problem) ? t('settings.runtime.problems.hints.reachLink') : t('settings.runtime.problems.hints.reach')
    case 'verify': return t('settings.runtime.problems.hints.verify')
    case 'start': return t('settings.runtime.problems.hints.start')
    default: return null
  }
}
</script>

<template>
  <section class="space-y-2 rounded-md border px-3 py-2.5 text-xs" data-testid="runtime-problems">
    <h4 class="font-medium">{{ runtime.state === 'connected' ? t('settings.runtime.problems.better') : t('settings.runtime.problems.title') }}</h4>
    <ul class="space-y-3">
      <li v-for="problem in problems" :key="problem.target" class="space-y-1.5" data-testid="runtime-problem" :data-step="problem.step">
        <p v-if="runtime.connection?.alternateTargets?.length" class="break-all font-mono">{{ problem.target }}</p>
        <ol v-if="problem.step" class="flex flex-wrap gap-x-4 gap-y-1">
          <li v-for="{ step, state } in steps(problem)" :key="step" class="flex items-center gap-1" :class="LOOK[state].class">
            <component :is="LOOK[state].icon" class="size-3" aria-hidden="true" />{{ t(LABELS[step]) }}<span class="sr-only">({{ t(`settings.runtime.problems.${state}`) }})</span>
          </li>
        </ol>
        <p v-if="advice(problem)" :data-testid="problem.failure ? 'runtime-connection-failure' : 'runtime-problem-hint'">{{ advice(problem) }}</p>
        <p class="whitespace-pre-line break-words text-muted-foreground" data-testid="runtime-connection-error">{{ problem.error }}</p>
      </li>
    </ul>
  </section>
</template>
