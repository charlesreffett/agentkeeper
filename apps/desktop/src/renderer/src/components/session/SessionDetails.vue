<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useNow } from '@vueuse/core'
import { toast } from 'vue-sonner'
import type { Agent, Plan } from '@shared/ipc-contract'
import { Circle as CircleIcon, CircleCheckBig, CornerDownRight, FileCode2, GitBranch, ListTodo, Loader2, Play, Tag } from '@/components/icons/app-icons'
import TokenBreakdownPopover from './TokenBreakdownPopover.vue'
import { useModelsQuery } from '@/composables/useModelsQuery'
import { jobDisplayState, useSessionActivity } from '@/composables/usePlanJobs'
import { useChangedFiles, useSessionWorkItem } from '@/composables/useSessionDetails'
import { runtimeOf } from '@shared/runtime-identity'
import { agentName } from '@/lib/agentName'
import { formatCost, formatRelativeTime } from '@/lib/format'
import { isPlanInterrupted, numstatPath, reconnectableAgents } from '@/lib/sessionDetails'
import { useRightPanelStore } from '@/stores/rightPanel'
import { useSessionStore, type LiveSession } from '@/stores/sessions'
import { formatters, t } from '@/i18n'

const props = defineProps<{ session: LiveSession; agentId: string; plan: Plan | null }>()
const emit = defineEmits<{ navigate: [] }>()

const store = useSessionStore()
const rightPanel = useRightPanelStore()
const router = useRouter()

const agent = computed(() =>
  props.session.agents.find(a => a.localId === props.agentId) ?? props.session.agents.find(a => a.isEntryPoint) ?? null)
// Scope labels to the harness, or another harness's model resolves to the Claude default.
const { resolvedLabelFor } = useModelsQuery(() => runtimeOf(props.session.localId), () => props.session.harnessId)

const turnCount = computed(() => store.sessionTurns[props.session.localId] ?? 0)
const totals = computed(() => store.sessionTokens[props.session.localId])
// Stored totals update after a turn; add the running turn so the number stays live.
const tokens = computed(() => (totals.value?.tokens ?? 0)
  + (store.sessionRunTokens[props.agentId] ?? 0)
  + (store.sessionOutputEstimates[props.agentId] ?? 0))

const { data: workItem, isError: workItemFailed } = useSessionWorkItem(() => props.session)
const { data: changedFiles, isPending: filesPending } = useChangedFiles(() => props.session)

const { activity } = useSessionActivity(computed(() => props.session.localId))
const now = useNow({ interval: 30_000 })
const progress = computed(() => activity.value?.progress[0] ?? null)
const review = computed(() => activity.value?.reviews[0] ?? null)
const progressState = computed(() => jobDisplayState(progress.value, now.value.getTime()))

const completedSteps = computed(() => props.plan?.steps.filter(step => step.status === 'complete').length ?? 0)
const planInterrupted = computed(() => isPlanInterrupted(props.plan, props.session.status))
const failedAgents = computed(() => reconnectableAgents(props.session.agents, props.session.agencyId))

const resuming = ref(false)
async function resumePlan() {
  resuming.value = true
  try {
    await window.agentkeeper.sessions.resume(props.session.localId)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  } finally {
    resuming.value = false
  }
}

const reconnecting = ref<string | null>(null)
async function reconnect(target: Agent) {
  reconnecting.value = target.localId
  try {
    await window.agentkeeper.sessions.reconnectMcp(target.localId)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  } finally {
    reconnecting.value = null
  }
}

function openStep(index: number) {
  if (!props.plan) return
  emit('navigate')
  void router.push({ path: `/planner/${props.plan.id}`, query: { step: String(index) } })
}

function openFile(file: string) {
  emit('navigate')
  rightPanel.openFileDiff(numstatPath(file))
}

function shortPath(file: string): string {
  const parts = file.split('/')
  return parts.length <= 3 ? file : `…/${parts.slice(-3).join('/')}`
}

function stepClass(status: string): string {
  switch (status) {
    case 'complete': return 'text-success'
    case 'running': return 'text-success animate-pulse'
    case 'failed': return 'text-destructive'
    case 'replanning': return 'text-warning'
    default: return 'text-muted-foreground/40'
  }
}

function priorityClass(priority: string | undefined): string {
  switch (priority?.toLowerCase()) {
    case 'highest':
    case 'critical':
    case 'high': return 'bg-destructive/15 text-destructive'
    case 'medium': return 'bg-warning/15 text-warning'
    case 'low': return 'bg-info/15 text-info'
    default: return 'bg-muted text-muted-foreground'
  }
}

const heading = 'mb-2 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground'
</script>

<template>
  <div class="divide-y divide-border/40 text-[11px]">
    <section v-if="planInterrupted || failedAgents.length" class="space-y-2 px-3 py-3">
      <h3 class="font-medium text-destructive">{{ t('sessions.context.needsAttention') }}</h3>
      <div v-if="planInterrupted" class="flex items-center justify-between gap-2">
        <span>{{ t('sessions.context.planStopped') }}</span>
        <button
          type="button"
          class="flex shrink-0 items-center gap-1 rounded bg-primary px-2 py-1 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          :disabled="resuming"
          @click="resumePlan"
        >
          <Loader2 v-if="resuming" class="size-3 animate-spin" />
          <Play v-else class="size-3" />
          {{ resuming ? t('sessions.context.resuming') : t('sessions.context.resumePlan') }}
        </button>
      </div>
      <div v-for="failed in failedAgents" :key="failed.localId" class="flex items-center justify-between gap-2">
        <span class="min-w-0 break-words">{{ t('sessions.context.agentFailed', { name: agentName(failed) }) }}</span>
        <button
          type="button"
          class="shrink-0 rounded bg-destructive/10 px-2 py-1 text-destructive hover:bg-destructive/20 disabled:opacity-50"
          :disabled="reconnecting !== null"
          @click="reconnect(failed)"
        >
          {{ reconnecting === failed.localId ? t('sessions.context.reconnecting') : t('sessions.context.reconnectMcp') }}
        </button>
      </div>
    </section>

    <section class="px-3 py-3">
      <dl class="space-y-1 [&>div]:flex [&>div]:items-center [&>div]:justify-between [&>div]:gap-2 [&_dt]:shrink-0 [&_dt]:text-muted-foreground">
        <div v-if="agent?.roleName">
          <dt>{{ t('sessions.context.role') }}</dt>
          <dd class="truncate font-medium">{{ agentName(agent) }}</dd>
        </div>
        <div>
          <dt>{{ t('sessions.context.model') }}</dt>
          <dd class="truncate font-mono text-primary">{{ resolvedLabelFor(agent?.model ?? session.model) }}</dd>
        </div>
        <div>
          <dt>{{ t('sessions.context.turns') }}</dt>
          <dd class="tabular-nums">{{ formatters.number(turnCount) }}</dd>
        </div>
        <div>
          <dt class="flex items-center gap-1">
            {{ t('sessions.context.tokens') }}
            <TokenBreakdownPopover :session-id="session.localId" side="bottom" />
          </dt>
          <dd class="tabular-nums">{{ formatters.number(tokens) }}</dd>
        </div>
        <div>
          <dt>{{ t('sessions.context.cost') }}</dt>
          <dd class="tabular-nums">{{ formatCost(totals?.costUsd ?? 0) }}</dd>
        </div>
        <div v-if="agent">
          <dt>{{ t('sessions.context.started') }}</dt>
          <dd>{{ formatRelativeTime(agent.startedAt) }}</dd>
        </div>
        <div v-if="session.branch">
          <dt class="flex items-center gap-1"><GitBranch class="size-3" />{{ t('sessions.context.branch') }}</dt>
          <dd class="truncate font-mono" :title="session.branch">{{ session.branch }}</dd>
        </div>
      </dl>
    </section>

    <section v-if="session.workItem" class="px-3 py-3">
      <h3 :class="heading"><Tag class="size-3" />{{ t('sessions.context.workItem') }}</h3>
      <p class="mb-1.5 font-medium leading-snug">{{ workItem?.title ?? session.workItem.title ?? session.workItem.externalRef }}</p>
      <p v-if="workItemFailed" class="mb-2 text-warning">{{ t('sessions.context.providerUnavailable') }}</p>
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
        <span class="font-mono">{{ session.workItem.externalRef }}</span>
        <span v-if="workItem?.priority" class="rounded px-1 text-[10px] font-medium" :class="priorityClass(workItem.priority)">{{ workItem.priority }}</span>
        <span v-if="workItem?.parentRef">{{ t('sessions.context.epic') }} <span class="font-mono">{{ workItem.parentRef }}</span></span>
        <span v-if="workItem?.storyPoints != null">{{ t('sessions.context.points') }} {{ workItem.storyPoints }}</span>
      </div>
    </section>

    <section v-if="plan" class="px-3 py-3">
      <h3 :class="heading">
        <ListTodo class="size-3" />{{ t('sessions.context.plan') }}
        <span class="ml-auto font-normal tabular-nums">{{ `${completedSteps}/${plan.steps.length}` }}</span>
      </h3>
      <p class="mb-1.5 truncate font-medium" :title="plan.title">{{ plan.title }}</p>
      <button
        v-for="(step, index) in plan.steps"
        :key="step.id"
        type="button"
        class="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-1.5 rounded px-1.5 py-1 text-left hover:bg-muted/50"
        :title="step.title"
        @click="openStep(index)"
      >
        <component :is="step.status === 'complete' ? CircleCheckBig : CircleIcon" class="size-3 shrink-0" :class="stepClass(step.status)" />
        <span class="truncate" :class="step.status === 'running' ? 'font-medium' : 'text-muted-foreground'">{{ step.title }}</span>
      </button>
    </section>

    <section v-if="progress || review" class="px-3 py-3">
      <h3 :class="heading">
        <CornerDownRight class="size-3" />{{ t('sessions.context.progress') }}
        <span
          v-if="progress"
          class="ml-auto font-normal"
          :class="{ 'text-success': progressState === 'working', 'text-warning': progressState === 'stale', 'text-destructive': progressState === 'blocked' }"
        >
          {{ t(`sessions.context.progressState.${progressState}`) }} · {{ formatRelativeTime(Date.parse(progress.createdAt), now.getTime()) }}
        </span>
      </h3>
      <p v-if="progress" class="leading-snug">{{ progress.note }}</p>
      <p v-if="review" class="mt-1.5 leading-snug" :class="review.verdict === 'approved' ? 'text-success' : 'text-destructive'" :title="review.summary">
        {{ t(review.verdict === 'approved' ? 'sessions.context.pushApprovedFor' : 'sessions.context.changesRequestedFor', { sha: review.headSha.slice(0, 7) }) }}
      </p>
    </section>

    <section v-if="session.worktreePath" class="px-3 py-3">
      <h3 :class="heading">
        <FileCode2 class="size-3" />{{ t('sessions.context.filesChanged') }}
        <span v-if="changedFiles?.length" class="ml-auto font-normal tabular-nums">{{ formatters.number(changedFiles.length) }}</span>
      </h3>
      <p v-if="filesPending" class="text-muted-foreground">{{ t('sessions.context.loading') }}</p>
      <p v-else-if="!changedFiles?.length" class="text-muted-foreground">{{ t('sessions.context.noChanges') }}</p>
      <button
        v-for="file in changedFiles"
        :key="file.file"
        type="button"
        class="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-1.5 rounded px-1.5 py-0.5 text-left hover:bg-muted/50"
        :title="file.file"
        :aria-label="t('sessions.context.openFileDiff', { file: file.file })"
        @click="openFile(file.file)"
      >
        <span class="flex-1 truncate font-mono">{{ shortPath(file.file) }}</span>
        <span v-if="file.added" class="shrink-0 tabular-nums text-diff-added">+{{ file.added }}</span>
        <span v-if="file.removed" class="shrink-0 tabular-nums text-diff-removed">-{{ file.removed }}</span>
      </button>
    </section>
  </div>
</template>
