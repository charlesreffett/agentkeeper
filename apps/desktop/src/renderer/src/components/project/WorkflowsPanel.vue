<script setup lang="ts">
import { computed, ref } from 'vue'
import { formatters, t } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useScheduleLifetime, useWorkflows } from '@/composables/useWorkflows'
import { ipcErrorMessage } from '@/lib/ipcError'
import { runCauseText, triggerText, workflowStatusText } from '@/lib/workflowText'
import { useRuntimesStore } from '@/stores/runtimes'
import { LOCAL_RUNTIME_ID, runtimeOf } from '@shared/runtime-identity'
import type { WorkflowOverview } from '@shared/ipc-contract'
import ActionRunHistory from './ActionRunHistory.vue'

type Definition = WorkflowOverview['definitions'][number]
type Approval = WorkflowOverview['approvals'][number]

const props = defineProps<{ projectPath: string; sessionLocalId: string }>()
const open = ref(false)
const inputs = ref('{}')
const error = ref('')
const historyOpen = ref(false)
const historyWorkspace = ref(props.projectPath)

const runtimes = useRuntimesStore()
const { overview, start, decide, cancel, configure } = useWorkflows(() => props.projectPath, () => props.sessionLocalId, open)
const { endsWithApp, shouldOffer, answer } = useScheduleLifetime(() => props.projectPath)

const definitions = computed(() => overview.data.value?.definitions ?? [])
const approvals = computed(() => new Map((overview.data.value?.approvals ?? []).map((approval) => [approval.id, approval])))
/** Still on, but the file is gone. */
const orphans = computed(() => [...approvals.value.values()].filter(({ id }) => !definitions.value.some((file) => file.id === id)))
const runs = computed(() => overview.data.value?.runs ?? [])
const names = computed(() => new Map(definitions.value.map(({ id, name }) => [id, name])))
const hasSchedule = (file: Definition) => (file.triggers ?? []).some((trigger) => 'schedule' in trigger)
const hasEvent = (file: Definition) => (file.triggers ?? []).some((trigger) => 'event' in trigger)
const isManual = (file: Definition) => (file.triggers ?? []).some((trigger) => 'manual' in trigger)
const machine = computed(() => {
  const id = runtimeOf(props.projectPath)
  return id === LOCAL_RUNTIME_ID ? t('projectActions.workflows.thisComputer') : runtimes.labelOf(id)
})

function output(value: string | null): Record<string, string> {
  try { const parsed = JSON.parse(value ?? '{}'); return parsed && typeof parsed === 'object' ? parsed : {} } catch { return {} }
}
function showReceipt(value: string | null) { historyWorkspace.value = output(value).worktreePath ?? props.projectPath; historyOpen.value = true }

function stateText(approval: Approval | undefined): string {
  if (!approval) return t('projectActions.workflows.off')
  return t(approval.active ? 'projectActions.workflows.enabled' : 'projectActions.workflows.paused')
}

function parsedInputs(): Record<string, unknown> {
  const parsed: unknown = JSON.parse(inputs.value)
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error(t('errors.workflows.invalidDefinition'))
  return parsed as Record<string, unknown>
}

async function attempt(work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work()
    error.value = ''
    return true
  } catch (failure) {
    error.value = ipcErrorMessage(failure)
    return false
  }
}

const launch = (file: Definition) => attempt(() => start.mutateAsync({ id: file.id, inputs: parsedInputs() }))
const disable = (id: string) => attempt(() => configure.mutateAsync({ id, options: null }))
const decideGate = (runId: string, stepId: string, stepAttempt: number, approved: boolean) => attempt(async () => {
  if (!await decide.mutateAsync({ runId, stepId, attempt: stepAttempt, approved })) throw new Error(t('projectActions.workflows.gateGone'))
})

const enable = (file: Definition) => attempt(() => configure.mutateAsync({
  id: file.id, options: { hash: file.hash, scope: file.scope, inputs: parsedInputs(), parentSessionId: props.sessionLocalId },
}))

/** The workflow whose card asks to keep agents running, until the user has answered once. */
const offerOn = computed(() => (shouldOffer.value ? definitions.value.find((file) => hasSchedule(file) && approvals.value.has(file.id))?.id : undefined))
const answerOffer = (keepRunning: boolean) => attempt(() => answer(keepRunning))
</script>
<template>
  <button class="rounded px-2 hover:bg-muted" data-testid="workflows-open" @click="open = true">{{ t('projectActions.workflows.title') }}</button>
  <Sheet v-model:open="open">
    <SheetContent class="overflow-auto sm:max-w-xl" data-testid="workflows-panel">
      <SheetHeader>
        <SheetTitle>{{ t('projectActions.workflows.title') }}</SheetTitle>
        <SheetDescription>{{ t('projectActions.workflows.description') }}</SheetDescription>
      </SheetHeader>
      <p v-if="error || overview.error.value" role="alert" class="mt-4 text-sm text-destructive">{{ error || ipcErrorMessage(overview.error.value) }}</p>
      <label class="mt-4 block text-sm font-medium">
        {{ t('projectActions.workflows.inputs') }}
        <textarea v-model="inputs" data-testid="workflow-inputs" class="mt-1 block w-full rounded-md border border-input bg-background p-2 font-mono text-xs" />
        <span class="mt-1 block text-xs font-normal text-muted-foreground">{{ t('projectActions.workflows.inputsHint') }}</span>
      </label>

      <p v-if="overview.data.value && !definitions.length && !orphans.length" class="mt-6 text-sm text-muted-foreground">{{ t('projectActions.workflows.empty') }}</p>
      <ul class="mt-6 space-y-3">
        <li v-for="item in orphans" :key="item.id" class="space-y-2 rounded-lg border p-3 text-sm" :data-workflow="item.id">
          <p class="flex items-baseline gap-2"><span class="min-w-0 flex-1 break-words font-medium">{{ item.id }}</span><span class="text-xs text-warning" data-testid="workflow-state">{{ stateText(item) }}</span></p>
          <p class="text-xs text-muted-foreground">{{ t('projectActions.workflows.pausedHint') }}</p>
          <Button size="sm" variant="outline" :disabled="configure.isPending.value" @click="disable(item.id)">{{ t('projectActions.workflows.disable') }}</Button>
        </li>
        <!-- Keyed by content, so an edit closes the opened source instead of swapping it under the button. -->
        <li v-for="file in definitions" :key="`${file.id}:${file.scope}:${file.hash}`" class="space-y-2 rounded-lg border p-3 text-sm" :data-workflow="file.id">
          <div class="flex items-baseline gap-2">
            <p class="min-w-0 flex-1">
              <span class="block break-words font-medium">{{ file.name }}</span>
              <span class="block break-all text-xs text-muted-foreground">{{ file.scope && t(`projectActions.workflows.scope.${file.scope}`) }} · {{ `${file.id}.md` }}</span>
            </p>
            <span
              v-if="hasSchedule(file) || hasEvent(file) || approvals.has(file.id)"
              class="shrink-0 text-xs"
              :class="approvals.get(file.id)?.active === false ? 'text-warning' : approvals.has(file.id) ? 'text-success' : 'text-muted-foreground'"
              data-testid="workflow-state"
            >{{ stateText(approvals.get(file.id)) }}</span>
          </div>
          <ul class="text-xs text-muted-foreground">
            <li v-for="(trigger, index) in file.triggers" :key="index">{{ triggerText(trigger) }}</li>
          </ul>
          <p v-if="file.precheck" class="break-words text-xs text-muted-foreground">{{ t('projectActions.workflows.precheck', { action: file.precheck }) }}</p>
          <p v-for="issue in file.errors" :key="issue" class="break-words text-xs text-destructive">{{ issue }}</p>
          <template v-if="approvals.get(file.id)">
            <p v-if="!approvals.get(file.id)!.active" class="text-xs text-warning">{{ t('projectActions.workflows.pausedHint') }}</p>
            <p v-if="approvals.get(file.id)!.nextRunAt" class="text-xs">{{ t('projectActions.workflows.nextRun', { time: formatters.dateTime(approvals.get(file.id)!.nextRunAt!) }) }}</p>
            <p class="break-all font-mono text-xs text-muted-foreground">{{ t('projectActions.workflows.approvedInputs', { inputs: JSON.stringify(approvals.get(file.id)!.inputs) }) }}</p>
            <p v-if="approvals.get(file.id)!.error" class="text-xs text-destructive">{{ t('projectActions.workflows.lastProblem', { error: approvals.get(file.id)!.error! }) }}</p>
          </template>
          <div v-if="offerOn === file.id" role="group" :aria-label="t('projectActions.workflows.offer.title')" class="space-y-2 rounded-md bg-muted p-3" data-testid="keep-running-offer">
            <p class="font-medium">{{ t('projectActions.workflows.offer.title') }}</p>
            <p class="text-xs text-muted-foreground">{{ t('projectActions.workflows.offer.description') }} {{ t('projectActions.workflows.offer.note') }}</p>
            <div class="flex flex-wrap gap-2">
              <Button size="sm" data-testid="offer-accept" @click="answerOffer(true)">{{ t('projectActions.workflows.offer.accept') }}</Button>
              <Button size="sm" variant="outline" data-testid="offer-decline" @click="answerOffer(false)">{{ t('projectActions.workflows.offer.decline') }}</Button>
            </div>
          </div>
          <p v-else-if="hasSchedule(file) && endsWithApp" class="text-xs text-muted-foreground" data-testid="schedules-end-with-app">{{ t('projectActions.workflows.onlyWhileOpen') }}</p>
          <p v-if="hasEvent(file)" class="text-xs text-muted-foreground">{{ t('projectActions.workflows.eventsHint', { machine }) }}</p>
          <details v-if="!file.errors.length && (hasSchedule(file) || hasEvent(file)) && !approvals.has(file.id)">
            <summary class="cursor-pointer text-xs font-medium">{{ t('projectActions.workflows.review') }}</summary>
            <pre class="my-2 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-2 text-xs">{{ file.source }}</pre>
            <p class="mb-2 text-xs text-muted-foreground">{{ t('projectActions.workflows.enableHint') }}</p>
            <Button size="sm" data-testid="workflow-enable" :disabled="configure.isPending.value" @click="enable(file)">{{ t('projectActions.workflows.enable') }}</Button>
          </details>
          <div class="flex flex-wrap gap-2">
            <Button v-if="isManual(file)" size="sm" variant="outline" :disabled="!!file.errors.length || start.isPending.value" @click="launch(file)">{{ t('projectActions.workflows.start') }}</Button>
            <Button v-if="approvals.has(file.id)" size="sm" variant="outline" data-testid="workflow-disable" :disabled="configure.isPending.value" @click="disable(file.id)">{{ t('projectActions.workflows.disable') }}</Button>
          </div>
        </li>
      </ul>

      <h3 class="mb-2 mt-6 text-sm font-semibold">{{ t('projectActions.workflows.runs') }}</h3>
      <p v-if="overview.data.value && !runs.length" class="text-sm text-muted-foreground">{{ t('projectActions.workflows.noRuns') }}</p>
      <section v-for="run in runs" :key="run.id" class="mb-3 rounded-lg border p-3 text-sm" :data-run="run.workflowId">
        <div class="flex items-baseline gap-2">
          <p class="min-w-0 flex-1 break-words font-medium">{{ names.get(run.workflowId) ?? run.workflowId }}</p>
          <span class="shrink-0 text-xs">{{ workflowStatusText(run.status) }}</span>
        </div>
        <p class="break-words text-xs text-muted-foreground">{{ runCauseText(run.trigger ?? {}) }}<template v-if="run.startedAt"> · {{ formatters.dateTime(run.startedAt) }}</template></p>
        <RouterLink v-if="run.planId" :to="`/planner/${encodeURIComponent(run.planId)}`" class="break-all font-mono text-xs underline">{{ run.planId }}</RouterLink>
        <Button v-if="['queued', 'running', 'waiting'].includes(run.status)" size="sm" variant="outline" class="mt-2 block" @click="attempt(() => cancel.mutateAsync(run.id))">{{ t('common.action.cancel') }}</Button>
        <div v-for="step in run.steps" :key="`${step.stepId}:${step.attempt}`" class="mt-2 border-t pt-2">
          <p>{{ step.precheck ? t('projectActions.workflows.precheckStep') : step.stepId }} · {{ workflowStatusText(step.status) }}</p>
          <RouterLink v-if="output(step.output).sessionId" :to="`/sessions/${encodeURIComponent(`${runtimeOf(run.id)}~${output(step.output).sessionId}`)}`" class="block break-all font-mono text-xs underline">{{ output(step.output).sessionId }}</RouterLink>
          <button v-if="output(step.output).actionRunId" class="font-mono text-xs underline" @click="showReceipt(step.output)">{{ output(step.output).actionRunId }}</button>
          <pre class="whitespace-pre-wrap break-all text-xs">{{ step.gate && step.status === 'waiting' ? output(step.output).prompt : step.precheck ? step.error : step.output || step.error }}</pre>
          <div v-if="step.gate && step.status === 'waiting' && run.status === 'waiting'" class="mt-2 flex gap-2">
            <Button size="sm" :disabled="decide.isPending.value" @click="decideGate(run.id, step.stepId, step.attempt, true)">{{ t('projectActions.workflows.approve') }}</Button>
            <Button size="sm" variant="outline" :disabled="decide.isPending.value" @click="decideGate(run.id, step.stepId, step.attempt, false)">{{ t('projectActions.workflows.reject') }}</Button>
          </div>
        </div>
      </section>
    </SheetContent>
  </Sheet>
  <ActionRunHistory v-model:open="historyOpen" :project-path="projectPath" :worktree-path="historyWorkspace" :session-local-id="sessionLocalId" />
</template>
