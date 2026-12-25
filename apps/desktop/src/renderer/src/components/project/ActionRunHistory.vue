<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { formatters, t } from '@/i18n'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useTerminalStore } from '@/stores/terminalStore'
import type { ActionRun } from '@shared/ipc-contract'
import { stripAnsi } from '@shared/project-config'
import { displayPath, LOCAL_RUNTIME_ID, runtimeOf } from '@shared/runtime-identity'
import { openBrowserTab } from '@/composables/useBrowserTabs'
import RunPortMenu from './RunPortMenu.vue'
import { isLiveRun, useActionRuns, useProjectActionMutations } from '@/composables/useProjectActions'

const props = defineProps<{ projectPath: string; worktreePath: string; sessionLocalId: string }>()
const open = defineModel<boolean>('open', { required: true })

const { runs, isLoading } = useActionRuns(() => props.worktreePath)
const { cancel, run: retry } = useProjectActionMutations()
const terminalStore = useTerminalStore()
const runtimeId = computed(() => runtimeOf(props.sessionLocalId))
const expanded = ref<string | null>(null)

// Task output streams here between run-changed events, which carry the tail only at the end.
const liveOutput = reactive(new Map<string, string>())
const off = window.agentkeeper.projectActions.onOutput(({ runId, chunk }) => {
  if (!runs.value.some((r) => r.id === runId)) return
  const next = (liveOutput.get(runId) ?? '') + chunk
  liveOutput.set(runId, next.length > 65_536 ? next.slice(-65_536) : next)
})
onBeforeUnmount(off)

function output(run: ActionRun): string {
  return stripAnsi(isLiveRun(run) ? (liveOutput.get(run.id) ?? run.outputTail) : run.outputTail)
}

function duration(run: ActionRun): string {
  const end = run.endedAt ?? Date.now()
  const seconds = Math.max(0, Math.round((end - run.startedAt) / 1000))
  return formatters.value.duration({ minutes: Math.floor(seconds / 60), seconds: seconds % 60 }, 'narrow')
}

const statusClass: Record<ActionRun['status'], string> = {
  running: 'bg-primary/10 text-primary',
  ready: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  succeeded: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  failed: 'bg-destructive/10 text-destructive',
  timed_out: 'bg-destructive/10 text-destructive',
  cancelled: 'bg-muted text-muted-foreground',
  interrupted: 'bg-muted text-muted-foreground',
}
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent side="right" class="flex w-[36rem] max-w-full flex-col gap-0 p-0 sm:max-w-[36rem]">
      <SheetHeader class="border-b border-border p-4">
        <SheetTitle>{{ t('projectActions.history.title') }}</SheetTitle>
        <SheetDescription class="font-mono text-xs truncate">{{ displayPath(worktreePath) }}</SheetDescription>
      </SheetHeader>
      <div class="flex-1 overflow-y-auto p-3">
        <p v-if="!isLoading && !runs.length" class="p-3 text-sm text-muted-foreground">{{ t('projectActions.history.empty') }}</p>
        <ul class="space-y-1.5">
          <li v-for="run in runs" :key="run.id" class="rounded-md border border-border text-xs">
            <button
              class="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted/50"
              :aria-expanded="expanded === run.id"
              @click="expanded = expanded === run.id ? null : run.id"
            >
              <span class="font-medium">{{ run.actionId }}</span>
              <span class="rounded-full px-1.5 py-0.5" :class="statusClass[run.status]">{{ t(`projectActions.status.${run.status}`) }}</span>
              <span v-if="run.historical" class="text-muted-foreground">{{ t('projectActions.history.historical') }}</span>
              <span v-if="run.exitCode !== null" class="text-muted-foreground">{{ t('projectActions.history.exit', { code: run.exitCode }) }}</span>
              <span class="text-muted-foreground">{{ t(`projectActions.trigger.${run.trigger}`) }}</span>
              <span class="ml-auto text-muted-foreground" :title="formatters.dateTime(run.startedAt)">
                {{ formatters.relative(run.startedAt) }} · {{ duration(run) }}
              </span>
            </button>
            <div v-if="expanded === run.id" class="space-y-2 border-t border-border px-3 py-2">
              <p class="break-all font-mono text-muted-foreground">{{ run.id }} · {{ run.revision || t('projectActions.history.unknownRevision') }}</p>
              <div class="flex flex-wrap gap-2">
                <button v-if="!isLiveRun(run)" class="rounded border border-border px-2 py-0.5 hover:bg-muted" :disabled="retry.isPending.value" @click="retry.mutate({ projectPath, worktreePath, actionId: run.actionId })">{{ t('projectActions.history.retry') }}</button>
                <a v-if="run.url && isLiveRun(run)" :href="run.url" @click.prevent="openBrowserTab({ localId: sessionLocalId, projectPath }, run.url!, true)" class="font-mono text-primary hover:underline">{{ run.url }}</a>
                <RunPortMenu v-if="run.url && isLiveRun(run) && runtimeId !== LOCAL_RUNTIME_ID" :url="run.url" :runtime-id="runtimeId" />
                <button
                  v-if="run.terminalId"
                  class="rounded border border-border px-2 py-0.5 hover:bg-muted"
                  @click="terminalStore.attachPty(run.terminalId, run.actionId)"
                >{{ t('projectActions.bar.showTerminal') }}</button>
                <button
                  v-if="isLiveRun(run)"
                  class="rounded border border-border px-2 py-0.5 hover:bg-muted"
                  :disabled="cancel.isPending.value"
                  @click="cancel.mutate(run.id)"
                >{{ t('projectActions.history.stop') }}</button>
              </div>
              <figure v-for="item in run.evidence" :key="item.capturedAt" class="space-y-1">
                <figcaption class="break-all">{{ item.url }} · {{ formatters.dateTime(item.capturedAt) }} · {{ item.sessionLocalId }} · {{ item.revision || t('projectActions.history.unknownRevision') }}</figcaption>
                <img :src="`data:image/png;base64,${item.screenshot}`" class="w-full" :alt="item.url" />
                <pre class="whitespace-pre-wrap break-all">{{ [...item.consoleErrors, ...item.networkErrors].join('\n') }}</pre>
              </figure>
              <pre class="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded bg-code p-2 font-mono text-[11px] text-code-foreground">{{ output(run) || t('projectActions.history.noOutput') }}</pre>
            </div>
          </li>
        </ul>
      </div>
    </SheetContent>
  </Sheet>
</template>
