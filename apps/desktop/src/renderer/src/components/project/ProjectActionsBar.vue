<script setup lang="ts">
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import { t } from '@/i18n'
import { Check, ExternalLink, Loader2, MoreHorizontal, Play, ShieldCheck, SquareTerminal, X } from '@/components/icons/app-icons'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTerminalStore } from '@/stores/terminalStore'
import type { ActionRun, ResolvedProjectAction } from '@shared/ipc-contract'
import {
  actionLabel,
  isLiveRun,
  requestTrust,
  useActionRuns,
  useProjectActionMutations,
  useProjectActionsState,
} from '@/composables/useProjectActions'
import { openBrowserTab } from '@/composables/useBrowserTabs'
import { useRuntimesStore } from '@/stores/runtimes'
import { LOCAL_RUNTIME_ID, runtimeOf } from '@shared/runtime-identity'
import WorkflowsPanel from './WorkflowsPanel.vue'
import ActionRunHistory from './ActionRunHistory.vue'
import RunPortMenu from './RunPortMenu.vue'

const props = defineProps<{ projectPath: string; worktreePath: string; sessionLocalId: string }>()

const { data: state } = useProjectActionsState(() => props.projectPath)
const { latestByAction, runs } = useActionRuns(() => props.worktreePath)
const { run, cancel } = useProjectActionMutations()
const terminalStore = useTerminalStore()
const runtimes = useRuntimesStore()
const runtimeId = computed(() => runtimeOf(props.sessionLocalId))
const isRemote = computed(() => runtimeId.value !== LOCAL_RUNTIME_ID)
const overflowOpen = ref(false)
const historyOpen = ref(false)

const PRIMARY = ['setup', 'dev', 'check'] as const
const actions = computed(() => state.value?.actions ?? [])
const primary = computed(() => PRIMARY.map((id) => actions.value.find((a) => a.id === id)).filter((a): a is ResolvedProjectAction => !!a))
const custom = computed(() => actions.value.filter((a) => !(PRIMARY as readonly string[]).includes(a.id)))
const untrusted = computed(() => state.value?.trust === 'untrusted')

function latest(id: string): ActionRun | undefined {
  return latestByAction.value.get(id)
}

function live(id: string): ActionRun | undefined {
  const last = latest(id)
  return last && isLiveRun(last) ? last : undefined
}

async function start(action: ResolvedProjectAction) {
  overflowOpen.value = false
  const current = live(action.id)
  if (current) {
    if (action.kind === 'server') await cancel.mutateAsync(current.id)
    return
  }
  try {
    const result = await run.mutateAsync({ projectPath: props.projectPath, worktreePath: props.worktreePath, actionId: action.id })
    if (result.status === 'started' && result.run.terminalId) openTerminal(result.run, action)
  } catch (error) {
    toast.error(t('projectActions.bar.startFailed', { action: actionLabel(action) }), {
      description: error instanceof Error ? error.message : String(error),
    })
  }
}

function openTerminal(runItem: ActionRun, action?: ResolvedProjectAction) {
  if (!runItem.terminalId) return
  terminalStore.attachPty(runItem.terminalId, action ? actionLabel(action) : runItem.actionId)
}

function urlTitle(url: string): string {
  return isRemote.value ? t('projectActions.port.openOn', { address: new URL(url).host, machine: runtimes.labelOf(runtimeId.value) }) : t('projectActions.bar.openUrl')
}

function statusTitle(action: ResolvedProjectAction): string {
  const last = latest(action.id)
  const base = `${actionLabel(action)} — ${action.command}`
  return last ? `${base}\n${t(`projectActions.status.${last.status}`)}${last.historical ? ` · ${t('projectActions.history.historical')}` : ''}` : base
}

const setupFailure = computed(() => {
  const last = latest('setup')
  return last && ['failed', 'timed_out', 'interrupted'].includes(last.status) ? last : null
})

const runningCount = computed(() => runs.value.filter(isLiveRun).length)
</script>

<template>
  <div class="flex items-center gap-1" role="toolbar" :aria-label="t('projectActions.bar.label')">
    <button
      v-if="untrusted && state"
      class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
      :title="t('projectActions.bar.untrustedHint')"
      @click="requestTrust(state)"
    >
      <ShieldCheck class="size-3" />
      {{ t('projectActions.bar.review') }}
    </button>

    <button v-if="setupFailure" class="rounded px-2 py-0.5 text-destructive hover:bg-destructive/10" @click="historyOpen = true">{{ t('projectActions.bar.setupFailed') }}</button>
    <template v-for="action in primary" :key="action.id">
      <span class="inline-flex items-center">
        <button
          class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-muted hover:text-foreground disabled:opacity-50"
          :title="statusTitle(action)"
          :aria-label="live(action.id) && action.kind === 'server' ? t('projectActions.bar.stop', { action: actionLabel(action) }) : t('projectActions.bar.run', { action: actionLabel(action) })"
          :disabled="!!live(action.id) && action.kind === 'task'"
          @click="start(action)"
        >
          <Loader2 v-if="live(action.id)?.status === 'running'" class="size-3 animate-spin" />
          <span v-else-if="live(action.id)?.status === 'ready'" class="size-1.5 rounded-full bg-emerald-500" />
          <Check v-else-if="latest(action.id)?.status === 'succeeded' && latest(action.id)?.historical === false" class="size-3 text-emerald-600" />
          <X v-else-if="latest(action.id) && !live(action.id) && latest(action.id)?.status !== 'cancelled' && latest(action.id)?.status !== 'succeeded'" class="size-3 text-destructive" />
          <Play v-else class="size-3" />
          {{ actionLabel(action) }}
          <span v-if="latest(action.id)?.historical && !live(action.id)" class="text-muted-foreground">· {{ t('projectActions.history.historical') }}</span>
        </button>
        <a
          v-if="live(action.id)?.url"
          :href="live(action.id)!.url!"
          @click.prevent="openBrowserTab({ localId: sessionLocalId, projectPath }, live(action.id)!.url!, true)"
          rel="noopener"
          class="inline-flex items-center gap-0.5 rounded px-1 py-0.5 font-mono text-primary hover:underline"
          :title="urlTitle(live(action.id)!.url!)"
        >
          {{ live(action.id)!.url!.replace(/^https?:\/\//, '') }}
          <ExternalLink class="size-3" />
        </a>
        <RunPortMenu v-if="live(action.id)?.url && isRemote" :url="live(action.id)!.url!" :runtime-id="runtimeId" />
        <button
          v-if="live(action.id)?.terminalId"
          class="rounded p-0.5 hover:bg-muted hover:text-foreground"
          :title="t('projectActions.bar.showTerminal')"
          :aria-label="t('projectActions.bar.showTerminal')"
          @click="openTerminal(live(action.id)!, action)"
        >
          <SquareTerminal class="size-3" />
        </button>
      </span>
    </template>

    <Popover v-model:open="overflowOpen">
      <PopoverTrigger as-child>
        <button class="rounded p-0.5 hover:bg-muted hover:text-foreground" :title="t('projectActions.bar.more')" :aria-label="t('projectActions.bar.more')">
          <MoreHorizontal class="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" class="w-56 p-1">
        <button
          v-for="action in custom"
          :key="action.id"
          class="flex w-full items-center gap-2 rounded px-3 py-1.5 text-left text-sm hover:bg-muted"
          :title="action.command"
          @click="start(action)"
        >
          <Loader2 v-if="live(action.id)" class="size-3 animate-spin" />
          <Play v-else class="size-3" />
          <span class="truncate">{{ actionLabel(action) }}</span>
        </button>
        <div v-if="custom.length" class="my-1 border-t border-border/50" />
        <button class="w-full rounded px-3 py-1.5 text-left text-sm hover:bg-muted" @click="overflowOpen = false; historyOpen = true">
          {{ t('projectActions.bar.history') }}
          <span v-if="runningCount" class="text-muted-foreground">· {{ t('projectActions.bar.runningCount', { count: runningCount }, runningCount) }}</span>
        </button>
      </PopoverContent>
    </Popover>

    <WorkflowsPanel :project-path="projectPath" :session-local-id="sessionLocalId" />
    <ActionRunHistory v-model:open="historyOpen" :session-local-id="sessionLocalId" :project-path="projectPath" :worktree-path="worktreePath" />
  </div>
</template>
