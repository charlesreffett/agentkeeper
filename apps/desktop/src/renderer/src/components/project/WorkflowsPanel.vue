<script setup lang="ts">
import { ref } from 'vue'
import { t } from '@/i18n'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import ActionRunHistory from './ActionRunHistory.vue'
import { useWorkflows } from '@/composables/useWorkflows'
const props = defineProps<{ projectPath: string; sessionLocalId: string }>()
const open = ref(false)
const inputs = ref('{}')
const error = ref('')
const historyOpen = ref(false)
const historyWorkspace = ref(props.projectPath)
function output(value: string | null): Record<string, string> {
  try { const parsed = JSON.parse(value ?? '{}'); return parsed && typeof parsed === 'object' ? parsed : {} } catch { return {} }
}
function showReceipt(value: string | null) { historyWorkspace.value = output(value).worktreePath ?? props.projectPath; historyOpen.value = true }
const { overview, start, decide, cancel } = useWorkflows(() => props.projectPath, () => props.sessionLocalId)
async function launch(id: string) {
  try {
    const parsed = JSON.parse(inputs.value)
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error(t('errors.workflows.invalidDefinition'))
    await start.mutateAsync({ id, inputs: parsed })
    error.value = ''
  } catch (failure) { error.value = String(failure) }
}
</script>
<template>
  <button class="rounded px-2 hover:bg-muted" @click="open = true">{{ t('projectActions.workflows.title') }}</button>
  <Sheet v-model:open="open">
    <SheetContent class="overflow-auto sm:max-w-xl">
      <SheetHeader><SheetTitle>{{ t('projectActions.workflows.title') }}</SheetTitle></SheetHeader>
      <label class="mt-4 block text-sm">{{ t('projectActions.workflows.inputs') }}<textarea v-model="inputs" class="block w-full rounded border bg-background p-2 font-mono" /></label>
      <p v-if="error || overview.error.value || decide.error.value" role="alert" class="text-destructive">{{ error || overview.error.value || decide.error.value }}</p>
      <section v-for="file in overview.data.value?.definitions" :key="file.id" class="my-3 rounded border p-2">
        <button :disabled="!!file.errors.length || start.isPending.value" class="underline disabled:opacity-50" @click="launch(file.id)">{{ file.name }} · {{ t('projectActions.workflows.start') }}</button>
        <p v-for="issue in file.errors" :key="issue" class="text-destructive">{{ issue }}</p>
      </section>
      <section v-for="run in overview.data.value?.runs" :key="run.id" class="my-3 rounded border p-2 text-sm">
        <p>{{ run.workflowId }} · {{ run.status }}</p><p class="break-all font-mono text-xs">{{ run.id }} · <RouterLink v-if="run.planId" :to="`/planner/${run.planId}`" class="underline">{{ run.planId }}</RouterLink></p>
        <button v-if="['queued', 'running', 'waiting'].includes(run.status)" @click="cancel.mutate(run.id)">{{ t('common.action.cancel') }}</button>
        <div v-for="step in run.steps" :key="`${step.stepId}:${step.attempt}`" class="mt-2 border-t pt-2">
          <p>{{ step.stepId }} · {{ step.status }}</p>
          <RouterLink v-if="output(step.output).sessionId" :to="`/sessions/${output(step.output).sessionId}`" class="block underline">{{ output(step.output).sessionId }}</RouterLink>
          <button v-if="output(step.output).actionRunId" class="underline" @click="showReceipt(step.output)">{{ output(step.output).actionRunId }}</button>
          <pre class="whitespace-pre-wrap break-all text-xs">{{ step.output || step.error }}</pre>
          <template v-if="step.gate && step.status === 'waiting' && run.status === 'waiting'">
            <button :disabled="decide.isPending.value" class="mr-3 underline" @click="decide.mutate({ runId: run.id, stepId: step.stepId, attempt: step.attempt, approved: true })">{{ t('projectActions.workflows.approve') }}</button>
            <button :disabled="decide.isPending.value" class="underline" @click="decide.mutate({ runId: run.id, stepId: step.stepId, attempt: step.attempt, approved: false })">{{ t('projectActions.workflows.reject') }}</button>
          </template>
        </div>
      </section>
    </SheetContent>
  </Sheet>
  <ActionRunHistory v-model:open="historyOpen" :project-path="projectPath" :worktree-path="historyWorkspace" :session-local-id="sessionLocalId" />
</template>
