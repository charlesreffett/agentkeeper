<script setup lang="ts">
import { t, formatters } from '@/i18n'
import { useTaskCleanup } from '@/composables/useTaskCleanup'
import { buildPlanExecutionPrompt, buildRemainingStepsPrompt, buildPlanRevisionPrompt } from '@shared/prompts/planner'
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft,
  RefreshCw,
  Play,
  Pause,
  X,
  Minus,
  MonitorPlay,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Plus,
  Loader2,
  Check,
  MoreHorizontal,
  GitBranch,
  Zap,
  File,
  Shield,
  Pencil,
  MessageSquare,
} from '@/components/icons/app-icons'
import { Comark } from '@comark/vue'
import { transcriptComponents, transcriptPlugins } from '@/lib/comark-config'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useAgenciesQuery } from '@/composables/useAgenciesQuery'
import { useSessionStore } from '@/stores/sessions'
import { useModelsQuery } from '@/composables/useModelsQuery'
import { useHarnessCapabilities } from '@/composables/useHarnessCapabilities'
import { pluginWorkItemPath } from '@/lib/pluginMachines'
import { useProviderWorkItems } from '@/composables/useProviderWorkItems'
import MachineLabel from '@/components/MachineLabel.vue'
import { agentPlan } from '@/lib/agentPlan'
import { stillHere } from '@/lib/stillHere'
import { displayPath, rawOf, runtimeOf } from '@shared/runtime-identity'
import { projectColor } from '@/lib/projectColor'
import PlanBriefPanel from '@/components/planner/PlanBriefPanel.vue'
import PlanJobsPanel from '@/components/planner/PlanJobsPanel.vue'
import ExecutionTargetPicker from '@/components/ExecutionTargetPicker.vue'
import { Checkbox } from '@/components/ui/checkbox'
import { HintTooltip } from '@/components/ui/tooltip'
import { defaultModelFor, rememberModel } from '@/composables/useModelMemory'
import type { Plan, PlanStep, PlanStepStatus, Session } from '@shared/ipc-contract'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

const route = useRoute()
const router = useRouter()
const { projects } = useProjectsQuery()
const sessionStore = useSessionStore()
const planId = computed(() => route.params.id as string)
const runtimeId = computed(() => runtimeOf(planId.value))
const { resolvedLabelFor } = useModelsQuery(runtimeId)
const { agenciesCapable } = useHarnessCapabilities(runtimeId)
const taskCleanup = useTaskCleanup()
const plan = ref<Plan | null>(null)
const { stateFor: providerStateFor } = useProviderWorkItems(computed(() =>
  plan.value?.workItem ? [{ runtimeId: runtimeId.value, reference: plan.value.workItem }] : [],
))
const providerWorkItemState = computed(() => providerStateFor(runtimeId.value, plan.value?.workItem))
const planProjectPath = ref<string | null>(null)
const { agencies } = useAgenciesQuery(planProjectPath)
const planProjectName = computed(() => {
  const p = projects.value.find((pr) => pr.path === planProjectPath.value)
  if (p) return p.name
  const path = planProjectPath.value
  return path ? displayPath(path).split('/').pop() ?? '' : ''
})
const loading = ref(false)
const generating = ref(false)
const replanning = ref(false)
const replanError = ref<string | null>(null)
const starting = ref(false)
const startError = ref<string | null>(null)
const resuming = ref(false)
const lastSession = ref<Session | null | undefined>(undefined)
// undefined = not yet loaded, null = session not found / deleted

// Which step indices are expanded
const expandedSteps = ref<Set<number>>(new Set())
// Which step's action dropdown is open (controlled so re-renders don't auto-close it)
const openStepDropdownIndex = ref<number | null>(null)
// Inline editing state
const editingStep = ref<{ index: number; field: 'title' | 'instructions' } | null>(null)
const editingValue = ref('')

// Per-step context editor state
const editingContext = ref<number | null>(null)
const contextValue = ref('')

// Prompt inline editing
const editingPrompt = ref(false)
const editingPromptValue = ref('')
const canEditPrompt = computed(() =>
  plan.value?.status !== 'running' && plan.value?.status !== 'complete',
)

// Run target chosen inline next to the Start button
const runAgencyKey = ref('')
const runModel = ref('')
const runHarnessId = ref<string | undefined>()
const runUseWorktree = ref(false)
const runAgency = computed(() =>
  agencies.value.find(a => `${a.scope}:${a.id}` === runAgencyKey.value) ?? null,
)
const runAgencyBlocked = computed(() =>
  Boolean(runAgency.value) && !agenciesCapable(runHarnessId.value),
)
// Seed once per plan: the plan object is replaced on every poll/update and
// must not clobber a pick the user just made.
let runTargetSeededFor: string | null = null
watch(plan, async (p) => {
  if (!p || runTargetSeededFor === p.id) return
  runTargetSeededFor = p.id
  runAgencyKey.value = p.agencyId && p.agencyScope ? `${p.agencyScope}:${p.agencyId}` : ''
  const settings = await window.agentkeeper.settings.getRuntime(runtimeOf(p.id))
  if (runTargetSeededFor !== p.id) return
  runHarnessId.value = settings.harnessId
  runModel.value = defaultModelFor(settings, settings.harnessId)
  runUseWorktree.value = settings.defaultUseWorktree
}, { immediate: true })


async function loadLastSession() {
  const ids = plan.value?.sessionIds
  if (!ids || ids.length === 0) { lastSession.value = null; return }
  const id = ids[ids.length - 1]!
  const path = planProjectPath.value
  if (!path) { lastSession.value = null; return }

  const live = sessionStore.getSession(id)
  if (live) { lastSession.value = live as Session; return }

  try {
    const all = await window.agentkeeper.sessions.listPersisted(path)
    lastSession.value = all.find(s => s.localId === id) ?? null
  } catch {
    lastSession.value = null
  }
}

// The route carries only the plan id; the plan's own project is discovered by
// scanning the projects of its runtime (the previously-resolved path is tried first).
async function loadPlan() {
  const id = planId.value
  if (!id) return
  loading.value = true
  try {
    const known = planProjectPath.value && runtimeOf(planProjectPath.value) === runtimeOf(id) ? planProjectPath.value : null
    const paths = projects.value.map((p) => p.path).filter((path) => runtimeOf(path) === runtimeOf(id))
    const searchPaths = known
      ? [known, ...paths.filter((p) => p !== known)]
      : paths
    for (const path of searchPaths) {
      const result = await window.agentkeeper.plans.get(path, id)
      if (result) {
        planProjectPath.value = path
        plan.value = result
        generating.value = false
        void loadLastSession()
        return
      }
    }
    generating.value = true
  } finally {
    loading.value = false
  }
}

watch(
  [planId, () => projects.value.map((p) => p.path).join(',')],
  loadPlan,
  { immediate: true },
)

// Auto-expand a step when navigated to via ?step=N
watch(
  () => route.query.step,
  (val) => {
    if (val === undefined || val === null) return
    const idx = parseInt(String(val), 10)
    if (!isNaN(idx) && idx >= 0) {
      expandedSteps.value.add(idx)
    }
  },
  { immediate: true },
)

// Reset orphaned running state after app restart
watch(plan, (p) => {
  if (p && p.status === 'running' && p.sessionIds.length === 0 && planProjectPath.value) {
    void window.agentkeeper.plans.update(planProjectPath.value, planId.value, { status: 'planned' })
      .then((updated) => { if (updated) { plan.value = updated; void loadLastSession() } })
  }
}, { immediate: true })

let unsubPlanUpdated: (() => void) | null = null

onMounted(async () => {
  const projectPath = planProjectPath.value
  if (projectPath && planId.value) {
    const fresh = await window.agentkeeper.plans.get(projectPath, planId.value)
    if (fresh) {
      plan.value = fresh
      generating.value = false
    }
  }

  unsubPlanUpdated = window.agentkeeper.plans.onUpdated(async ({ projectPath: p, id: updatedId }) => {
    const expectedPath = planProjectPath.value
    if (!expectedPath || p !== expectedPath || updatedId !== planId.value) return
    const fresh = await window.agentkeeper.plans.get(p, updatedId)
    if (fresh) {
      plan.value = fresh
      generating.value = false
      void loadLastSession()
    }
  })
})

onUnmounted(() => {
  unsubPlanUpdated?.()
  unsubPlanUpdated = null
})

// ── Computed helpers ─────────────────────────────────────────────────────────

const planRef = computed(() => plan.value?.planRef ?? rawOf(planId.value).slice(0, 8).toUpperCase())
const workItemPath = computed(() => {
  const reference = plan.value?.workItem
  if (!reference) return null
  return pluginWorkItemPath(runtimeId.value, reference.sourceId, reference.itemId)
})

const totalMinutes = computed(() =>
  plan.value?.estimatedMinutes || plan.value?.steps.reduce((s, x) => s + x.estimatedMinutes, 0) || 0,
)

const completedMinutes = computed(() =>
  plan.value?.steps.reduce((s, x) => s + (x.actualMinutes ?? (x.status === 'complete' ? x.estimatedMinutes : 0)), 0) ?? 0,
)

const progressPercent = computed(() => {
  if (!plan.value?.steps.length) return 0
  const done = plan.value.steps.filter((s) => s.status === 'complete').length
  return Math.round((done / plan.value.steps.length) * 100)
})

const remainingMinutes = computed(() => {
  if (!totalMinutes.value) return 0
  return Math.max(0, totalMinutes.value - completedMinutes.value)
})

const distinctModels = computed(() => {
  if (!plan.value) return new Set<string>()
  return new Set(plan.value.steps.map((s) => s.model))
})

const isMixedModels = computed(() => distinctModels.value.size > 1)

const singleModel = computed(() =>
  isMixedModels.value ? null : ([...distinctModels.value][0] ?? null),
)

const parallelCount = computed(() =>
  plan.value?.steps.filter((s) => s.parallel).length ?? 0,
)

const isInterrupted = computed(() => {
  if (!plan.value || plan.value.status !== 'running') return false
  if (lastSession.value === undefined) return false
  if (lastSession.value === null) return true
  const stoppedStatuses: string[] = ['idle', 'completed', 'inactive', 'error', 'suspended']
  return stoppedStatuses.includes(lastSession.value.status)
})

const isSessionDeleted = computed(() => isInterrupted.value && lastSession.value === null)
const canPickRunTarget = computed(() =>
  plan.value?.status === 'planned' || isSessionDeleted.value,
)

const lastSessionId = computed(() => {
  const ids = plan.value?.sessionIds
  return ids && ids.length > 0 ? ids[ids.length - 1]! : null
})

// ── Formatters ───────────────────────────────────────────────────────────────

function fmt(total: number): string {
  if (!total) return '—'
  return formatters.value.duration({ hours: Math.floor(total / 60), minutes: total % 60 })
}

function fmtEst(total: number): string {
  return total ? t('planner.detail.estimatedTime', { time: fmt(total) }) : '—'
}

// ── Step visuals ─────────────────────────────────────────────────────────────

function modelDotClass(model: string): string {
  if (model.includes('haiku')) return 'bg-success'
  if (model.includes('opus')) return 'bg-highlight'
  if (model.includes('sonnet')) return 'bg-info'
  return 'bg-muted-foreground'
}

function stepCircleClass(step: PlanStep): string {
  switch (step.status) {
    case 'complete':    return 'bg-success border-success text-success-foreground'
    case 'running':     return 'bg-background border-success text-success'
    case 'failed':      return 'bg-destructive border-destructive text-destructive-foreground'
    case 'skipped':     return 'bg-muted border-muted text-muted-foreground'
    case 'replanning':  return 'bg-warning border-warning text-warning-foreground'
    default:            return 'bg-background border-border text-muted-foreground'
  }
}

function connectorClass(step: PlanStep): string {
  switch (step.status) {
    case 'complete':   return 'bg-success'
    case 'running':    return 'bg-success/40'
    case 'replanning': return 'bg-warning/40'
    default:           return 'bg-border'
  }
}

function stepCardBorderClass(step: PlanStep): string {
  switch (step.status) {
    case 'running':    return 'border-l-2 border-l-green-500'
    case 'failed':     return 'border-l-2 border-l-destructive'
    case 'replanning': return 'border-l-2 border-l-amber-500'
    default:           return ''
  }
}

function toggleStep(index: number) {
  if (expandedSteps.value.has(index)) {
    expandedSteps.value.delete(index)
  } else {
    expandedSteps.value.add(index)
  }
}

// ── Step mutation helpers ─────────────────────────────────────────────────────

async function persistSteps(steps: PlanStep[]) {
  if (!planProjectPath.value) return
  // JSON round-trip strips Vue reactive Proxy wrappers — contextBridge cannot serialize Proxy objects
  const rawSteps = JSON.parse(JSON.stringify(steps)) as PlanStep[]
  const updated = await window.agentkeeper.plans.update(planProjectPath.value, planId.value, { steps: rawSteps })
  if (updated) {
    plan.value = updated
  } else {
    console.error('[PlannerDetailView] persistSteps: update returned null — plan may not exist:', planId.value)
  }
}

async function moveStep(index: number, dir: -1 | 1) {
  if (!plan.value) return
  const steps = [...plan.value.steps]
  const target = index + dir
  if (target < 0 || target >= steps.length) return
  ;[steps[index], steps[target]] = [steps[target]!, steps[index]!]
  await persistSteps(steps)
}

async function toggleApproval(index: number) {
  if (!plan.value) return
  await persistSteps(
    plan.value.steps.map((s, i) =>
      i === index ? { ...s, requiresApproval: !s.requiresApproval } : s,
    ),
  )
}

async function toggleParallel(index: number) {
  if (!plan.value) return
  await persistSteps(
    plan.value.steps.map((s, i) =>
      i === index ? { ...s, parallel: !s.parallel } : s,
    ),
  )
}

async function skipStep(index: number) {
  if (!plan.value) return
  const step = plan.value.steps[index]
  if (!step) return
  const next: PlanStepStatus = step.status === 'skipped' ? 'pending' : 'skipped'
  await persistSteps(
    plan.value.steps.map((s, i) => i === index ? { ...s, status: next } : s),
  )
}

async function removeStep(index: number) {
  if (!plan.value) return
  await persistSteps(
    plan.value.steps.filter((_, i) => i !== index),
  )
}

async function addStep() {
  if (!plan.value) return
  const newStep: PlanStep = {
    id: crypto.randomUUID(),
    title: t('planner.detail.newStep'),
    summary: '',
    instructions: '',
    filesInScope: [],
    model: 'default',
    estimatedMinutes: 15,
    agent: 'main',
    parallel: false,
    status: 'pending',
  }
  const steps = [...plan.value.steps, newStep]
  await persistSteps(steps)
  const newIndex = steps.length - 1
  expandedSteps.value.add(newIndex)
  await nextTick()
  startEdit(newIndex, 'title')
}

// ── Inline editing ────────────────────────────────────────────────────────────

function startEdit(index: number, field: 'title' | 'instructions') {
  const step = plan.value?.steps[index]
  if (!step) return
  editingStep.value = { index, field }
  editingValue.value = field === 'title' ? step.title : (step.instructions ?? '')
}

async function commitEdit() {
  const editing = editingStep.value
  if (!editing || !plan.value) { editingStep.value = null; return }
  const { index, field } = editing
  editingStep.value = null
  if (!editingValue.value.trim()) return
  await persistSteps(
    plan.value.steps.map((s, i) =>
      i === index ? { ...s, [field]: editingValue.value.trim() } : s,
    ),
  )
}

// ── Prompt editing ────────────────────────────────────────────────────────────

function startPromptEdit() {
  editingPromptValue.value = plan.value?.prompt ?? ''
  editingPrompt.value = true
}

async function commitPromptEdit() {
  editingPrompt.value = false
  if (!planProjectPath.value || !plan.value) return
  const updated = await window.agentkeeper.plans.update(
    planProjectPath.value,
    planId.value,
    { prompt: editingPromptValue.value.trim() || undefined },
  )
  if (updated) plan.value = updated
}

// ── Context injection ─────────────────────────────────────────────────────────

function openContextEditor(index: number) {
  editingContext.value = index
  contextValue.value = plan.value?.steps[index]?.context ?? ''
  expandedSteps.value.add(index)
}

async function saveContext(index: number) {
  if (!plan.value) { editingContext.value = null; return }
  editingContext.value = null
  await persistSteps(
    plan.value.steps.map((s, i) =>
      i === index ? { ...s, context: contextValue.value.trim() || undefined } : s,
    ),
  )
}

async function saveBrief(brief: string) {
  if (!plan.value || !planProjectPath.value) return
  const updated = await window.agentkeeper.plans.update(planProjectPath.value, planId.value, { brief })
  if (updated) plan.value = updated
}

// ── Prompt builder helper ─────────────────────────────────────────────────────

// ── Actions ──────────────────────────────────────────────────────────────────

function startAllSteps() {
  if (plan.value) void launchPlanRun(buildPlanExecutionPrompt(agentPlan(plan.value)))
}

async function launchPlanRun(prompt: string) {
  if (!plan.value || !planProjectPath.value || runAgencyBlocked.value) return
  const projectPath = planProjectPath.value
  const cur = plan.value
  const agency = runAgency.value
  const model = runModel.value || undefined
  const harnessId = runHarnessId.value
  // The orchestrator only creates an agency worktree when given a branch name.
  const branchRequest = runUseWorktree.value
    ? `plan/${cur.planRef ?? rawOf(cur.id).slice(0, 8)}`
    : null
  if (!agency && model) void rememberModel(runtimeId.value, model, harnessId)
  starting.value = true
  startError.value = null
  const here = stillHere(router)
  try {
    const updated = await window.agentkeeper.plans.update(projectPath, planId.value, {
      status: 'running',
      agencyId: agency?.id ?? null,
      agencyScope: agency?.scope ?? null,
    })
    if (updated) plan.value = updated

    const sessionId = agency
      ? (await window.agentkeeper.agencies.start({
          projectPath,
          agencyId: agency.id,
          agencyScope: agency.scope,
          initialPrompt: prompt,
          useWorktree: branchRequest !== null,
          ...(branchRequest ? { branch: branchRequest } : {}),
          model,
          harnessId,
          workItem: cur.workItem ?? null,
        })).instanceId
      : await startSoloPlanRun(projectPath, prompt, branchRequest, {
          model,
          harnessId,
          workItem: cur.workItem ?? null,
        })
    if (sessionId) {
      const withSession = await window.agentkeeper.plans.update(projectPath, planId.value, {
        sessionIds: [...(plan.value?.sessionIds ?? []), sessionId],
      })
      if (withSession) plan.value = withSession
    }
    if (here()) void router.push(`/sessions/${sessionId}`)
  } catch (err) {
    console.error('Failed to start plan:', err)
    startError.value = err instanceof Error ? err.message : String(err)
    await window.agentkeeper.plans.update(projectPath, planId.value, { status: 'planned' }).catch(() => {})
    if (plan.value) plan.value = { ...plan.value, status: 'planned' }
  } finally {
    starting.value = false
  }
}

async function startSoloPlanRun(
  projectPath: string,
  prompt: string,
  branchRequest: string | null,
  opts: { model?: string; harnessId?: string; workItem: Plan['workItem'] | null },
): Promise<string> {
  const wt = branchRequest
    ? await window.agentkeeper.worktrees.create(projectPath, { baseRef: 'HEAD', branchRequest })
    : null
  return sessionStore.start({
    projectPath,
    ...(wt ? { worktreePath: wt.path, branch: wt.branch } : {}),
    initialPrompt: prompt,
    model: opts.model,
    harnessId: opts.harnessId,
    workItem: opts.workItem ?? null,
  })
}

async function resetToPlanned() {
  if (!plan.value || !planProjectPath.value) return
  const updated = await window.agentkeeper.plans.update(
    planProjectPath.value,
    planId.value,
    { status: 'planned' },
  )
  if (updated) plan.value = updated
}

async function resumePlanSession() {
  if (!plan.value || !planProjectPath.value || !lastSessionId.value || !lastSession.value) return
  resuming.value = true
  const here = stillHere(router)
  try {
    sessionStore.openPersisted(lastSession.value as Session)
    await window.agentkeeper.sessions.resume(lastSessionId.value)
    if (here()) void router.push(`/sessions/${lastSessionId.value}`)
  } catch (err) {
    console.error('Failed to resume plan session:', err)
  } finally {
    resuming.value = false
  }
}

function startNewPlanSession() {
  if (plan.value) void launchPlanRun(buildRemainingStepsPrompt(agentPlan(plan.value)))
}

async function replan() {
  if (!plan.value) return
  if (!planProjectPath.value) return
  const project = { path: planProjectPath.value }
  replanError.value = null
  replanning.value = true
  generating.value = true
  const cur = plan.value
  const prompt = buildPlanRevisionPrompt(agentPlan(cur))
  try {
    await sessionStore.start({
      projectPath: project.path,
      workItem: cur.workItem ?? null,
      initialPrompt: prompt,
    })
  } catch (err) {
    replanError.value = err instanceof Error ? err.message : String(err)
    generating.value = false
  } finally {
    replanning.value = false
  }
}
</script>

<template>
  <div class="h-full flex flex-col bg-background" :data-runtime-id="runtimeId">
    <!-- Initial load spinner -->
    <div v-if="loading" class="flex-1 flex items-center justify-center text-sm text-muted-foreground">
      <Loader2 class="size-4 animate-spin mr-2" /> {{ t('planner.detail.loading') }}
    </div>

    <!-- Generating (no plan yet) -->
    <div v-else-if="generating && !plan" class="flex-1 flex flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
      <Loader2 class="size-5 animate-spin" />
      <span class="font-medium">{{ t('planner.detail.generatingPlan') }}</span>
      <span class="text-xs opacity-60">{{ t('planner.detail.generatingHint') }}</span>
    </div>

    <!-- Plan not found -->
    <div v-else-if="!plan" class="flex-1 flex flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
      <span>{{ t('planner.detail.planNotFound') }}</span>
      <button class="text-xs text-primary hover:underline" @click="void router.push('/planner')">
        {{ t('planner.detail.backToPlanner') }}
      </button>
    </div>

    <template v-else>
      <!-- Header -->
      <div class="shrink-0 px-6 pt-5 pb-4">
        <!-- Breadcrumb + actions row -->
        <div class="flex items-start justify-between gap-4 mb-1">
          <div class="flex items-center gap-2">
            <button
              class="size-6 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors -ml-1"
              @click="void router.push('/planner')"
            >
              <ArrowLeft :size="15" />
            </button>
            <span class="text-xs text-muted-foreground font-mono">{{ t('planner.detail.planReference', { ref: planRef }) }}</span>
            <span
              v-if="planProjectName"
              class="flex items-center gap-1.5 text-xs text-muted-foreground"
            >
              <span class="size-2 rounded-full shrink-0" :style="{ backgroundColor: projectColor(planProjectName) }" />
              {{ planProjectName }}
            </span>
            <MachineLabel :of="planId" />
          </div>

          <!-- Context-sensitive action buttons -->
          <div class="flex items-center gap-2 shrink-0">
            <button v-if="planProjectPath && plan.status !== 'complete'" class="rounded border px-3 py-1.5 text-sm" @click="void taskCleanup.preview({ kind: 'plan', id: planId, projectPath: planProjectPath })">
              {{ t('projectActions.cleanup.title') }}
            </button>
            <span v-if="replanError" class="text-xs text-destructive max-w-48 truncate">{{ replanError }}</span>
            <span v-if="startError" class="text-xs text-destructive max-w-48 truncate" :title="startError">{{ startError }}</span>

            <template v-if="canPickRunTarget">
              <span v-if="runAgencyBlocked" class="text-[11px] text-destructive">
                {{ t('planner.detail.agenciesUnsupportedOnThisHarness') }}
              </span>
              <ExecutionTargetPicker
              :runtime-id="runtimeId"
                v-model="runModel"
                v-model:harness-id="runHarnessId"
                v-model:agency-key="runAgencyKey"
                :agencies="agencies"
                allow-agencies
                harness-switchable
              />
              <HintTooltip :label="t('sessions.launch.worktreeHint')">
                <label class="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer">
                  <Checkbox :model-value="runUseWorktree" @update:model-value="runUseWorktree = $event === true" />
                  <span>{{ t('sessions.launch.worktree') }}</span>
                </label>
              </HintTooltip>
            </template>

            <!-- Running state, session active: Open session + Pause -->
            <template v-if="plan.status === 'running' && plan.sessionIds.length > 0 && !isInterrupted">
              <button
                class="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md border border-border hover:bg-muted/60 transition-colors"
                @click="void router.push(lastSessionId ? `/sessions/${lastSessionId}` : '/sessions')"
              >
                <MonitorPlay :size="14" />
                {{ t('planner.detail.openSession') }}
              </button>
              <button
                class="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md border border-border hover:bg-muted/60 transition-colors"
                @click="resetToPlanned"
              >
                <Pause :size="14" />
                {{ t('planner.detail.pause') }}
              </button>
            </template>

            <!-- Running state, session interrupted — Resume -->
            <template v-else-if="isInterrupted && !isSessionDeleted">
              <button
                class="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                :disabled="resuming"
                @click="resumePlanSession"
              >
                <Loader2 v-if="resuming" :size="14" class="animate-spin" />
                <Play v-else :size="14" />
                {{ resuming ? t('planner.detail.resuming') : t('planner.detail.resumeSession') }}
              </button>
              <button
                class="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md border border-border hover:bg-muted/60 transition-colors"
                @click="resetToPlanned"
              >
                <Pause :size="14" />
                {{ t('planner.detail.reset') }}
              </button>
            </template>

            <!-- Running state, session deleted: Start new session -->
            <template v-else-if="isInterrupted && isSessionDeleted">
              <button
                class="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                :disabled="starting || runAgencyBlocked"
                @click="startNewPlanSession"
              >
                <Loader2 v-if="starting" :size="14" class="animate-spin" />
                <Play v-else :size="14" />
                {{ starting ? t('planner.detail.starting') : runAgency ? t('planner.detail.startNewAgencyRun') : t('planner.detail.startNewSession') }}
              </button>
              <button
                class="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md border border-border hover:bg-muted/60 transition-colors"
                @click="resetToPlanned"
              >
                <X :size="14" />
                {{ t('planner.detail.reset') }}
              </button>
            </template>

            <!-- Idle/planned state: Start all steps -->
            <button
              v-if="plan.status === 'planned'"
              class="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed"
              :disabled="starting || runAgencyBlocked"
              @click="startAllSteps"
            >
              <Loader2 v-if="starting" :size="14" class="animate-spin" />
              <Play v-else :size="14" />
              {{ starting ? t('planner.detail.starting') : t('planner.detail.startAllSteps') }}
            </button>

            <!-- Complete state: Open session (only when a session still exists) -->
            <button
              v-if="plan.status === 'complete' && lastSessionId"
              class="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md border border-border hover:bg-muted/60 transition-colors"
              @click="void router.push(`/sessions/${lastSessionId}`)"
            >
              <MonitorPlay :size="14" />
              {{ t('planner.detail.openSession') }}
            </button>

            <!-- Re-plan (all states except drafting mid-regen) -->
            <button
              class="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md border border-border hover:bg-muted/60 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              :disabled="replanning"
              @click="replan"
            >
              <RefreshCw :size="14" :class="replanning ? 'animate-spin' : ''" />
              {{ replanning ? t('planner.detail.planningProgress') : t('planner.detail.rePlan') }}
            </button>

            <button
              class="size-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
              @click="void router.push('/planner')"
            >
              <X :size="15" />
            </button>
          </div>
        </div>

        <h1 class="text-2xl font-bold tracking-tight">{{ plan.title }}</h1>
      </div>

      <!-- Regenerating banner -->
      <div
        v-if="generating"
        class="shrink-0 flex items-center gap-2 mx-6 mb-3 px-3 py-2 bg-primary/5 border border-primary/20 rounded-md text-xs text-primary"
      >
        <Loader2 class="size-3 animate-spin shrink-0" />
        {{ t('planner.detail.regenerating') }}
      </div>

      <div class="flex-1 min-h-0 overflow-y-auto px-6 pb-6 flex flex-col gap-4">
        <!-- Stats card -->
        <div class="rounded-lg border border-border">
          <div class="grid grid-cols-6 divide-x divide-border">
            <!-- STATUS -->
            <div class="px-4 py-3 rounded-l-lg">
              <p class="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase mb-2">{{ t('planner.detail.status') }}</p>
              <span
                class="inline-flex items-center gap-1.5 text-xs px-2 py-0.5 rounded-full font-medium"
                :class="{
                  'bg-success/15 text-success': plan.status === 'running',
                  'border border-border text-muted-foreground': plan.status === 'planned',
                  'bg-warning/15 text-warning': plan.status === 'drafting',
                  'bg-highlight/10 text-highlight': plan.status === 'complete',
                }"
              >
                <span
                  v-if="plan.status === 'running'"
                  class="size-1.5 rounded-full bg-success animate-pulse"
                />
                {{
                  plan.status === 'planned' ? t('planner.detail.idle') :
                  plan.status === 'drafting' ? t('planner.detail.planning') :
                  plan.status === 'running' ? t('planner.detail.running') : t('planner.detail.complete')
                }}
              </span>
            </div>

            <!-- PLANNING MODEL -->
            <div class="px-4 py-3">
              <p class="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase mb-2">{{ t('planner.detail.planningModel') }}</p>
              <div class="flex items-center gap-1.5">
                <span class="size-2 rounded-full shrink-0" :class="modelDotClass(singleModel ?? 'sonnet')" />
                <span class="text-xs font-mono">{{ singleModel ?? t('planner.detail.mixed') }}</span>
              </div>
            </div>

            <!-- TICKETS -->
            <div class="px-4 py-3">
              <p class="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase mb-2">{{ t('planner.detail.tickets') }}</p>
              <router-link
                v-if="plan.workItem && workItemPath && providerWorkItemState?.status === 'available'"
                :to="workItemPath"
                class="text-sm px-2 py-0.5 rounded-md border border-border font-mono bg-background hover:bg-muted/60 transition-colors"
              >
                {{ plan.workItem.externalRef }}
                <span class="ml-1 text-muted-foreground">
                  {{ providerWorkItemState.item.statusLabel ?? providerWorkItemState.item.status }}
                </span>
              </router-link>
              <div v-else-if="plan.workItem && providerWorkItemState?.status === 'unavailable'">
                <span class="text-sm px-2 py-0.5 rounded-md border border-border font-mono bg-background text-muted-foreground">
                  {{ plan.workItem.externalRef }}
                </span>
                <p class="mt-1.5 text-[11px] text-warning">{{ t('plugins.view.notAvailable') }}</p>
              </div>
              <span
                v-else-if="plan.workItem"
                class="text-sm px-2 py-0.5 rounded-md border border-border font-mono bg-background text-muted-foreground"
              >{{ plan.workItem.externalRef }}</span>
              <span v-else class="text-sm px-2 py-0.5 rounded-md border border-border font-mono bg-background text-muted-foreground">—</span>
            </div>

            <!-- ESTIMATED -->
            <div class="px-4 py-3">
              <p class="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase mb-2">{{ t('planner.detail.estimated') }}</p>
              <span class="text-sm font-semibold">{{ totalMinutes ? fmt(totalMinutes) : '—' }}</span>
            </div>

            <!-- REMAINING / ELAPSED -->
            <div class="px-4 py-3">
              <p class="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase mb-2">
                {{ plan.status === 'complete' ? t('planner.detail.elapsed') : t('planner.detail.remaining') }}
              </p>
              <span class="text-sm font-semibold">
                {{ plan.status === 'complete' ? fmt(completedMinutes) : (totalMinutes ? fmt(remainingMinutes) : '—') }}
              </span>
            </div>

            <!-- PROGRESS -->
            <div class="px-4 py-3 rounded-r-lg">
              <p class="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase mb-2">{{ t('planner.detail.progress') }}</p>
              <div v-if="plan.status === 'drafting'" class="text-sm text-muted-foreground italic">{{ t('planner.detail.drafting') }}</div>
              <div v-else class="flex flex-col gap-1">
                <div class="w-full h-1.5 rounded-full bg-muted overflow-hidden min-w-[80px]">
                  <div
                    class="h-full rounded-full transition-all"
                    :class="plan.status === 'complete' ? 'bg-highlight' : 'bg-success'"
                    :style="{ width: `${progressPercent}%` }"
                  />
                </div>
                <span class="text-sm font-semibold tabular-nums">{{ formatters.percent(progressPercent / 100) }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- Prompt -->
        <div v-if="plan.prompt || canEditPrompt" class="rounded-lg border border-border px-4 py-3">
          <p class="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase mb-2">{{ t('planner.detail.prompt') }}</p>
          <textarea
            v-if="editingPrompt"
            v-model="editingPromptValue"
            rows="4"
            autofocus
            class="w-full text-sm bg-background border border-border rounded px-2 py-1.5 outline-none focus:ring-1 focus:ring-ring resize-none"
            @keydown.enter.exact.prevent="void commitPromptEdit()"
            @keydown.escape.prevent="editingPrompt = false"
            @blur="void commitPromptEdit()"
          />
          <div
            v-else-if="canEditPrompt"
            class="group flex items-start gap-1.5 text-sm italic text-foreground/80 leading-relaxed cursor-text hover:bg-muted/40 px-2 py-1 rounded -mx-2 transition-colors"
            @click="startPromptEdit()"
          >
            <span class="flex-1" :class="plan.prompt ? '' : 'text-muted-foreground/50 not-italic'">
              {{ plan.prompt ?? t('planner.detail.addPrompt') }}
            </span>
            <Pencil :size="10" class="opacity-0 group-hover:opacity-50 text-muted-foreground shrink-0 mt-0.5 transition-opacity" />
          </div>
          <p v-else class="text-sm italic text-foreground/80">{{ plan.prompt }}</p>
        </div>

        <PlanBriefPanel :brief="plan.brief" @save="(b) => void saveBrief(b)" />
        <PlanJobsPanel v-if="planProjectPath" :plan="plan" :project-path="planProjectPath" />

        <!-- Steps -->
        <div>
          <!-- Steps header -->
          <div class="flex items-center justify-between mb-3">
            <div class="flex items-baseline gap-2">
              <span class="text-sm font-semibold">{{ t('planner.detail.stepCount', { count: formatters.number(plan.steps.length) }, plan.steps.length) }}</span>
              <span class="text-xs text-muted-foreground">
                <span v-if="parallelCount > 0">{{ t('planner.detail.parallelHint') }}</span>
              </span>
            </div>
            <button
              class="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
              @click="void addStep()"
            >
              <Plus :size="13" />
              {{ t('planner.detail.addStep') }}
            </button>
          </div>

          <!-- Step list with timeline -->
          <div class="flex flex-col">
            <div
              v-for="(step, index) in plan.steps"
              :key="step.id"
              class="flex gap-3"
            >
              <!-- Timeline column -->
              <div class="flex flex-col items-center shrink-0">
                <!-- Circle + optional pulse halo -->
                <div class="relative flex items-center justify-center shrink-0">
                  <span
                    v-if="step.status === 'running'"
                    class="absolute inset-0 rounded-full bg-success/25 animate-ping"
                  />
                  <div
                    class="size-7 rounded-full border-2 flex items-center justify-center text-xs font-semibold z-10"
                    :class="stepCircleClass(step)"
                  >
                    <Loader2   v-if="step.status === 'running'"    :size="12" class="animate-spin" />
                    <Check     v-else-if="step.status === 'complete'"  :size="13" />
                    <X         v-else-if="step.status === 'failed'"    :size="13" />
                    <Minus     v-else-if="step.status === 'skipped'"   :size="13" />
                    <RefreshCw v-else-if="step.status === 'replanning'" :size="11" class="animate-spin" />
                    <span      v-else>{{ formatters.number(index + 1) }}</span>
                  </div>
                </div>
                <!-- Connector line (with gate marker when next step needs approval) -->
                <div
                  v-if="index < plan.steps.length - 1"
                  class="w-0.5 flex-1 min-h-[16px] relative"
                  :class="connectorClass(step)"
                >
                  <!-- Approval gate indicator on the line leading into a gated step -->
                  <div
                    v-if="plan.steps[index + 1]?.requiresApproval"
                    class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 size-4 rounded-full bg-warning/20 border border-warning/40 flex items-center justify-center"
                    :title="t('planner.detail.approvalGatePlanPausesHere')"
                  >
                    <Shield :size="8" class="text-warning" />
                  </div>
                </div>
              </div>

              <!-- Card -->
              <div
                class="flex-1 mb-2 rounded-lg border border-border bg-card overflow-hidden"
                :class="stepCardBorderClass(step)"
              >
                <!-- Card header (always visible, clickable to expand) -->
                <div
                  class="flex items-center gap-2 px-4 py-3 cursor-pointer hover:bg-muted/20 transition-colors select-none"
                  @click="toggleStep(index)"
                >
                  <!-- Expand chevron -->
                  <component
                    :is="expandedSteps.has(index) ? ChevronDown : ChevronRight"
                    :size="14"
                    class="shrink-0 text-muted-foreground"
                  />

                  <!-- Title -->
                  <span class="flex-1 text-sm font-semibold min-w-0 truncate">{{ step.title }}</span>

                  <!-- Running / skipped badges -->
                  <span
                    v-if="step.status === 'running'"
                    class="shrink-0 text-[10px] px-2 py-0.5 rounded-md bg-success/10 text-success border border-success/20"
                  >
                    {{ t('planner.detail.runningProgress') }}
                  </span>
                  <span
                    v-else-if="step.status === 'skipped'"
                    class="shrink-0 text-[10px] px-2 py-0.5 rounded-md bg-muted text-muted-foreground"
                  >
                    {{ t('planner.detail.skipped') }}
                  </span>

                  <!-- Controls row -->
                  <div class="flex items-center gap-0.5 shrink-0" @click.stop>
                    <!-- Approval gate toggle -->
                    <button
                      class="size-6 flex items-center justify-center rounded transition-colors"
                      :class="step.requiresApproval
                        ? 'text-warning hover:bg-warning/20'
                        : 'text-muted-foreground/30 hover:text-muted-foreground hover:bg-muted/60'"
                      :title="step.requiresApproval ? t('planner.detail.removeApprovalGate') : t('planner.detail.addApprovalGateHint')"
                      @click="toggleApproval(index).catch((e: unknown) => console.error('[PlannerDetailView] toggleApproval failed:', e))"
                    >
                      <Shield :size="12" />
                    </button>
                    <!-- Reorder up -->
                    <button
                      class="size-6 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors disabled:opacity-30"
                      :disabled="index === 0"
                      @click="void moveStep(index, -1)"
                    >
                      <ChevronUp :size="13" />
                    </button>
                    <!-- Reorder down -->
                    <button
                      class="size-6 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors disabled:opacity-30"
                      :disabled="index === (plan?.steps.length ?? 1) - 1"
                      @click="void moveStep(index, 1)"
                    >
                      <ChevronDown :size="13" />
                    </button>
                    <!-- Context menu -->
                    <DropdownMenu
                      :open="openStepDropdownIndex === index"
                      @update:open="(v: boolean) => { openStepDropdownIndex = v ? index : (null as null) }"
                    >
                      <DropdownMenuTrigger as-child>
                        <button
                          class="size-6 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
                        >
                          <MoreHorizontal :size="13" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" class="w-48">
                        <DropdownMenuItem @click="toggleParallel(index).catch((e: unknown) => console.error('[PlannerDetailView] toggleParallel failed:', e))">
                          <GitBranch :size="13" class="text-muted-foreground shrink-0" />
                          {{ step.parallel ? t('planner.detail.makeSequential') : t('planner.detail.markAsParallel') }}
                        </DropdownMenuItem>
                        <DropdownMenuItem @click="toggleApproval(index).catch((e: unknown) => console.error('[PlannerDetailView] toggleApproval failed:', e))">
                          <Shield :size="13" class="text-muted-foreground shrink-0" />
                          {{ step.requiresApproval ? t('planner.detail.removeApprovalGate') : t('planner.detail.addApprovalGate') }}
                        </DropdownMenuItem>
                        <DropdownMenuItem @click="openContextEditor(index)">
                          <MessageSquare :size="13" class="text-muted-foreground shrink-0" />
                          {{ step.context ? t('planner.detail.editContext') : t('planner.detail.attachContext') }}
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled>
                          <Zap :size="13" class="text-muted-foreground shrink-0" />
                          {{ t('planner.detail.changeModel') }}
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled>
                          <Play :size="13" class="text-muted-foreground shrink-0" />
                          {{ t('planner.detail.runOnlyThisStep') }}
                        </DropdownMenuItem>
                        <DropdownMenuItem @click="skipStep(index).catch((e: unknown) => console.error('[PlannerDetailView] skipStep failed:', e))">
                          <X :size="13" class="text-muted-foreground shrink-0" />
                          {{ step.status === 'skipped' ? t('planner.detail.unskipStep') : t('planner.detail.skipStep') }}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          class="text-destructive focus:text-destructive"
                          @click="removeStep(index).catch((e: unknown) => console.error('[PlannerDetailView] removeStep failed:', e))"
                        >
                          <X :size="13" class="shrink-0" />
                          {{ t('planner.detail.removeStep') }}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>

                <!-- Meta row -->
                <div class="flex items-center gap-1.5 px-4 pb-2.5 text-xs text-muted-foreground flex-wrap">
                  <span class="size-2 rounded-full shrink-0" :class="modelDotClass(step.model)" />
                  <span class="font-mono">{{ resolvedLabelFor(step.model) }}</span>
                  <span class="text-border">·</span>
                  <span>{{ fmtEst(step.estimatedMinutes) }}</span>
                  <template v-if="step.actualMinutes != null">
                    <span class="text-border">·</span>
                    <span>{{ t('planner.detail.actualTime', { time: fmt(step.actualMinutes) }) }}</span>
                  </template>
                  <span class="text-border">·</span>
                  <span>{{ t('planner.detail.agentName', { agent: step.agent }) }}</span>
                  <template v-if="step.filesInScope?.length">
                    <span class="text-border">·</span>
                    <span class="flex items-center gap-0.5">
                      <File :size="10" />
                      {{ formatters.number(step.filesInScope.length) }}
                    </span>
                  </template>
                  <span
                    v-if="step.parallel"
                    class="ml-0.5 px-1.5 py-0.5 rounded bg-info/10 text-info text-[10px] flex items-center gap-1"
                  >
                    <GitBranch :size="9" />
                    {{ t('planner.detail.parallel') }}
                  </span>
                  <span
                    v-if="step.requiresApproval"
                    class="ml-0.5 px-1.5 py-0.5 rounded bg-warning/10 text-warning text-[10px] flex items-center gap-1"
                  >
                    <Shield :size="9" />
                    {{ t('planner.detail.gate') }}
                  </span>
                  <span
                    v-if="step.context"
                    class="ml-0.5 text-warning/70"
                    :title="t('planner.detail.hasAttachedContext')"
                  >
                    <MessageSquare :size="10" />
                  </span>
                </div>

                <!-- Expanded content -->
                <div v-if="expandedSteps.has(index)" class="border-t border-border px-4 py-3 space-y-3">
                  <!-- Editable title -->
                  <div>
                    <p class="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase mb-1">{{ t('planner.detail.title') }}</p>
                    <input
                      v-if="editingStep?.index === index && editingStep.field === 'title'"
                      v-model="editingValue"
                      class="w-full text-sm bg-background border border-border rounded px-2 py-1 outline-none focus:ring-1 focus:ring-ring"
                      @keydown.enter.prevent="void commitEdit()"
                      @keydown.escape.prevent="editingStep = null"
                      @blur="void commitEdit()"
                      @click.stop
                    />
                    <div
                      v-else
                      class="group flex items-center gap-1.5 text-sm font-semibold cursor-text hover:bg-muted/40 px-2 py-1 rounded -mx-2 transition-colors"
                      @click.stop="startEdit(index, 'title')"
                    >
                      <span class="flex-1">{{ step.title }}</span>
                      <Pencil :size="10" class="opacity-0 group-hover:opacity-50 text-muted-foreground shrink-0 transition-opacity" />
                    </div>
                  </div>

                  <!-- Summary (read-only) -->
                  <div v-if="step.summary">
                    <p class="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase mb-1">{{ t('planner.detail.summary') }}</p>
                    <p class="text-sm">{{ step.summary }}</p>
                  </div>

                  <!-- Editable instructions -->
                  <div>
                    <p class="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase mb-1">{{ t('planner.detail.fullInstructions') }}</p>
                    <textarea
                      v-if="editingStep?.index === index && editingStep.field === 'instructions'"
                      v-model="editingValue"
                      rows="4"
                      class="w-full text-sm bg-background border border-border rounded px-2 py-1.5 outline-none focus:ring-1 focus:ring-ring resize-none"
                      @keydown.escape.prevent="editingStep = null"
                      @blur="void commitEdit()"
                      @click.stop
                    />
                    <div
                      v-else
                      class="group flex items-start gap-1.5 text-sm text-foreground/80 leading-relaxed cursor-text hover:bg-muted/40 px-2 py-1 rounded -mx-2 transition-colors"
                      @click.stop="startEdit(index, 'instructions')"
                    >
                      <template v-if="step.instructions">
                        <Suspense>
                          <Comark class="flex-1 prose prose-sm dark:prose-invert max-w-none" :markdown="step.instructions" :plugins="transcriptPlugins" :components="transcriptComponents" />
                          <template #fallback>
                            <span class="flex-1 whitespace-pre-wrap">{{ step.instructions }}</span>
                          </template>
                        </Suspense>
                      </template>
                      <span v-else class="flex-1 text-muted-foreground/60 italic">{{ t('planner.detail.clickToAddInstructions') }}</span>
                      <Pencil :size="10" class="opacity-0 group-hover:opacity-50 text-muted-foreground shrink-0 mt-0.5 transition-opacity" />
                    </div>
                  </div>

                  <!-- Context injection (shown when set or actively editing) -->
                  <div v-if="editingContext === index || step.context">
                    <p class="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase mb-1 flex items-center gap-1.5">
                      <MessageSquare :size="10" class="text-warning" />
                      {{ t('planner.detail.additionalContext') }}
                    </p>
                    <textarea
                      v-if="editingContext === index"
                      v-model="contextValue"
                      rows="3"
                      :placeholder="t('planner.detail.contextPlaceholder')"
                      class="w-full text-sm bg-background border border-warning/30 rounded px-2 py-1.5 outline-none focus:ring-1 focus:ring-warning/50 resize-none"
                      @keydown.escape.prevent="editingContext = null"
                      @blur="void saveContext(index)"
                      @click.stop
                    />
                    <div
                      v-else-if="step.context"
                      class="text-sm text-foreground/80 leading-relaxed cursor-text hover:bg-muted/40 px-2 py-1 rounded -mx-2 transition-colors"
                      @click.stop="openContextEditor(index)"
                    >
                      {{ step.context }}
                    </div>
                  </div>

                  <!-- Files in scope -->
                  <div v-if="step.filesInScope?.length">
                    <p class="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase mb-1.5">
                      {{ t('planner.detail.filesInScope', { count: formatters.number(step.filesInScope.length) }, step.filesInScope.length) }}
                    </p>
                    <div class="space-y-1">
                      <div
                        v-for="f in step.filesInScope"
                        :key="f"
                        class="flex items-center gap-1.5 text-xs text-muted-foreground"
                      >
                        <File :size="11" class="shrink-0" />
                        <span class="font-mono">{{ f }}</span>
                      </div>
                    </div>
                  </div>

                  <!-- Step action buttons -->
                  <div class="flex items-center gap-2 pt-1 flex-wrap">
                    <button
                      class="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md border border-border hover:bg-muted/60 transition-colors"
                      @click.stop="startEdit(index, 'instructions')"
                    >
                      <Pencil :size="11" />
                      {{ t('planner.detail.edit') }}
                    </button>
                    <button class="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md border border-border hover:bg-muted/60 transition-colors">
                      <RefreshCw :size="11" />
                      {{ t('planner.detail.rePlan') }}
                    </button>
                    <button
                      class="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md border border-border hover:bg-muted/60 transition-colors"
                      @click.stop="toggleParallel(index).catch((e: unknown) => console.error('[PlannerDetailView] toggleParallel failed:', e))"
                    >
                      <GitBranch :size="11" />
                      {{ step.parallel ? t('planner.detail.makeSequential') : t('planner.detail.markAsParallel') }}
                    </button>
                    <button
                      class="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md border border-border hover:bg-muted/60 transition-colors"
                      @click.stop="openContextEditor(index)"
                    >
                      <MessageSquare :size="11" />
                      {{ step.context ? t('planner.detail.editContext') : t('planner.detail.attachContext') }}
                    </button>
                    <button
                      class="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md border border-border hover:bg-muted/60 transition-colors"
                      @click.stop="skipStep(index).catch((e: unknown) => console.error('[PlannerDetailView] skipStep failed:', e))"
                    >
                      <X :size="11" />
                      {{ step.status === 'skipped' ? t('planner.detail.unskip') : t('planner.detail.skip') }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
