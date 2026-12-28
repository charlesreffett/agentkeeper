<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { t } from '@/i18n'
import type { Agency, RoleEffort, WorkItem } from '@shared/ipc-contract'
import { LOCAL_RUNTIME_ID, runtimeOf } from '@shared/runtime-identity'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useRuntimesStore } from '@/stores/runtimes'
import { useSessionStore } from '@/stores/sessions'
import { stillHere } from '@/lib/stillHere'
import { useModelsQuery } from '@/composables/useModelsQuery'
import { useHarnessCapabilities } from '@/composables/useHarnessCapabilities'
import { defaultModelFor } from '@/composables/useModelMemory'
import { Button } from '@/components/ui/button'
import ExecutionTargetPicker from '@/components/ExecutionTargetPicker.vue'

const props = defineProps<{
  open: boolean
  sourceId: string
  item: WorkItem | null
  suggestedProjectPath?: string
}>()
const emit = defineEmits<{ close: [] }>()

const dialog = ref<HTMLDialogElement | null>(null)
const projectPath = ref('')
const agencies = ref<Agency[]>([])
const agencyKey = ref('')
const prompt = ref('')
const model = ref('')
const harnessId = ref<string | undefined>()
const effort = ref<RoleEffort>('medium')
const useWorktree = ref(false)
const branch = ref('')
const starting = ref(false)
const error = ref('')
const router = useRouter()
const sessions = useSessionStore()
const runtimes = useRuntimesStore()
const { projects: allProjects } = useProjectsQuery()
const projects = computed(() => allProjects.value.filter(project => !runtimes.isRefOffline(project.path)))
const runtimeId = computed(() => (projectPath.value ? runtimeOf(projectPath.value) : LOCAL_RUNTIME_ID))
const { models, effortLevelsFor, defaultEffortFor, defaultValue, error: modelsError } = useModelsQuery(runtimeId, () => harnessId.value)
const { agenciesCapable } = useHarnessCapabilities(runtimeId)
const isAgency = computed(() => Boolean(agencyKey.value))
const agencySupported = computed(() => agenciesCapable(harnessId.value))

const reference = computed(() => props.item ? {
  sourceId: props.sourceId,
  itemId: props.item.id,
  externalRef: props.item.externalRef,
  title: props.item.title,
} : null)

watch([models, defaultValue], () => {
  if (models.value.length && !models.value.some(option => option.value === model.value)) model.value = defaultValue.value
}, { immediate: true })

watch([model, () => harnessId.value], () => {
  const levels = effortLevelsFor(model.value)
  if (!levels.includes(effort.value)) effort.value = defaultEffortFor(model.value) ?? levels[0] ?? ''
})

async function loadProjectOptions(): Promise<void> {
  agencies.value = projectPath.value
    ? await window.agentkeeper.agencies.list(projectPath.value).catch(() => [])
    : []
  if (!agencies.value.some(agency => `${agency.scope}:${agency.id}` === agencyKey.value)) agencyKey.value = ''
}

async function loadRuntimeDefaults(): Promise<void> {
  const target = runtimeId.value
  const settings = await window.agentkeeper.settings.getRuntime(target)
  if (runtimeId.value !== target) return
  harnessId.value = settings.harnessId
  model.value = defaultModelFor(settings, settings.harnessId)
  effort.value = settings.defaultEffort
  useWorktree.value = settings.defaultUseWorktree
}

// Harnesses, models and defaults belong to the machine the project is on.
watch(runtimeId, () => { if (props.open) void loadRuntimeDefaults().catch((cause: unknown) => { error.value = String(cause) }) })

watch(() => props.open, async open => {
  if (!open || !props.item) { dialog.value?.close(); return }
  agencyKey.value = ''; prompt.value = t('plugins.workItem.defaultPrompt', { ref: props.item.externalRef, title: props.item.title }); branch.value = ''; error.value = ''
  projectPath.value = projects.value.some(project => project.path === props.suggestedProjectPath) ? props.suggestedProjectPath! : ''
  await Promise.all([loadRuntimeDefaults(), loadProjectOptions()]); await nextTick(); dialog.value?.showModal()
})

async function worktree(): Promise<{ path?: string; branch?: string }> {
  if (!useWorktree.value) return {}
  if (!branch.value.trim()) throw new Error(t('plugins.workItem.branchRequired'))
  const created = await window.agentkeeper.worktrees.create(projectPath.value, { branchRequest: branch.value.trim() })
  return { path: created.path, branch: created.branch }
}

async function start(): Promise<void> {
  if (!props.item || !reference.value || !projectPath.value || !prompt.value.trim()) return
  starting.value = true; error.value = ''
  const here = stillHere(router)
  try {
    if (isAgency.value) {
      const agency = agencies.value.find(candidate => `${candidate.scope}:${candidate.id}` === agencyKey.value)
      if (!agency) throw new Error(t('plugins.workItem.agencyRequired'))
      const instance = await window.agentkeeper.agencies.start({ projectPath: projectPath.value, agencyId: agency.id, agencyScope: agency.scope, initialPrompt: prompt.value.trim(), useWorktree: useWorktree.value, branch: branch.value.trim() || undefined, model: model.value, harnessId: harnessId.value, workItem: reference.value })
      emit('close')
      if (here()) await router.push(`/sessions/${instance.instanceId}`)
      return
    }
    const wt = await worktree()
    const localId = await sessions.start({ projectPath: projectPath.value, worktreePath: wt.path, branch: wt.branch, initialPrompt: prompt.value.trim(), model: model.value, harnessId: harnessId.value, ...(effort.value ? { effort: effort.value } : {}), workItem: reference.value })
    emit('close')
    if (here()) await router.push(`/sessions/${localId}`)
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause) }
  finally { starting.value = false }
}
</script>

<template>
  <dialog ref="dialog" class="w-full max-w-lg rounded-lg border border-popover-border bg-popover p-0 text-foreground shadow-dialog backdrop:bg-black/30 backdrop:backdrop-blur-sm" @cancel.prevent="emit('close')" @close="emit('close')">
    <form class="flex flex-col" @submit.prevent="start">
      <header class="flex items-center justify-between border-b border-border px-4 py-3">
        <div><span class="text-sm font-semibold">{{ t('plugins.workItem.title') }}</span><span class="ml-2 font-mono text-xs text-muted-foreground">{{ item?.externalRef }}</span></div>
        <button type="button" class="text-lg text-muted-foreground hover:text-foreground" :aria-label="t('common.action.close')" @click="emit('close')">×</button>
      </header>
      <div class="space-y-3 p-4">
        <label class="block space-y-1"><span class="text-xs font-medium">{{ t('plugins.workItem.project') }}</span><select v-model="projectPath" class="w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm" @change="loadProjectOptions"><option value="">{{ t('plugins.workItem.selectProject') }}</option><option v-for="project in projects" :key="project.path" :value="project.path">{{ [project.name, runtimes.machineOf(project.path)].filter(Boolean).join(' · ') }}</option></select></label>
        <label class="block space-y-1"><span class="text-xs font-medium">{{ t('plugins.workItem.modelOrAgency') }}</span><ExecutionTargetPicker :runtime-id="runtimeId" v-model="model" v-model:harness-id="harnessId" v-model:agency-key="agencyKey" :agencies="agencies" allow-agencies harness-switchable display="field" /></label>
        <label class="block space-y-1"><span class="text-xs font-medium">{{ t('plugins.workItem.initialPrompt') }}</span><textarea v-model="prompt" rows="4" class="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm" /></label>
        <label v-if="!isAgency && effortLevelsFor(model).length" class="block space-y-1"><span class="text-xs font-medium">{{ t('plugins.workItem.effort') }}</span><select v-model="effort" class="w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm"><option v-for="level in effortLevelsFor(model)" :key="level">{{ level }}</option></select></label>
        <p v-if="modelsError" class="text-xs text-destructive">{{ t('plugins.workItem.modelsUnavailable') }}</p>
        <p v-if="isAgency && !agencySupported" class="text-xs text-destructive">{{ t('plugins.workItem.agenciesUnsupported') }}</p>
        <div class="space-y-2 rounded-md border border-border bg-muted/20 p-3"><label class="flex items-center gap-2 text-xs font-medium"><input v-model="useWorktree" type="checkbox" /> {{ t('plugins.workItem.createWorktree') }}</label><input v-if="useWorktree" v-model="branch" class="w-full rounded-md border border-input bg-background px-3 py-1.5 font-mono text-sm" :placeholder="t('plugins.workItem.branchName')" /></div>
        <p v-if="error" class="text-xs text-destructive">{{ error }}</p>
      </div>
      <footer class="flex justify-end gap-2 border-t border-border px-4 py-3"><Button type="button" variant="ghost" size="sm" @click="emit('close')">{{ t('common.action.cancel') }}</Button><Button type="submit" size="sm" :disabled="starting || !projectPath || !prompt.trim() || (isAgency && !agencySupported)">{{ starting ? t('plugins.workItem.starting') : isAgency ? t('plugins.workItem.startAgency') : t('plugins.workItem.title') }}</Button></footer>
    </form>
  </dialog>
</template>
