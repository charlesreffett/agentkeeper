<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Check, ChevronDown, Folder, GitBranch, Search, ServerIcon } from '@/components/icons/app-icons'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Checkbox } from '@/components/ui/checkbox'
import { HintTooltip } from '@/components/ui/tooltip'
import { useGitBranches } from '@/composables/useGitBranches'
import { useRuntimesStore } from '@/stores/runtimes'
import type { RuntimeId } from '@shared/runtime-identity'
import { activeBranchToInitialize } from '@/components/session/draftBranch'
import { t } from '@/i18n'

export interface LaunchProject {
  /** The copy a click picks. */
  path: string
  name: string
  /** Paths as the user knows them, one per machine. */
  locations: string[]
  /** Paths of every copy, to mark the entry in use. */
  members: string[]
}

const props = defineProps<{
  projectPath: string | null
  projects: LaunchProject[]
  runtimeId: RuntimeId
  /** Machines this session can run on; the choice is offered when there is one. */
  runtimes: RuntimeId[]
  branch: string
  useWorktree: boolean
}>()

const emit = defineEmits<{
  'update:projectPath': [value: string]
  'update:runtimeId': [value: RuntimeId]
  'initialize:branch': [value: string]
  'update:branch': [value: string]
  'update:useWorktree': [value: boolean]
  'newProject': []
  'cloneProject': []
  'manageProjects': []
}>()

const machines = useRuntimesStore()
const runOnOpen = ref(false)
const projectOpen = ref(false)
const branchOpen = ref(false)
const projectQuery = ref('')
const branchQuery = ref('')
const projectSearch = ref<HTMLInputElement | null>(null)
const branchSearch = ref<HTMLInputElement | null>(null)
const path = computed(() => props.projectPath)
const { isRepo, branches, currentBranch, isLoading, refetch } = useGitBranches(path)

const selectedProject = computed(() => props.projects.find((p) => props.projectPath !== null && p.members.includes(props.projectPath)))
const filteredProjects = computed(() => {
  const q = projectQuery.value.trim().toLowerCase()
  return q ? props.projects.filter((p) => `${p.name} ${p.locations.join(' ')}`.toLowerCase().includes(q)) : props.projects
})
const filteredBranches = computed(() => {
  const q = branchQuery.value.trim().toLowerCase()
  return q ? branches.value.filter((b) => b.name.toLowerCase().includes(q)) : branches.value
})

watch(projectOpen, (open) => {
  if (open) { projectQuery.value = ''; void nextTick(() => projectSearch.value?.focus()) }
})
watch(branchOpen, (open) => {
  if (open) { branchQuery.value = ''; void refetch(); void nextTick(() => branchSearch.value?.focus()) }
})
watch([() => props.projectPath, currentBranch], () => {
  const activeBranch = activeBranchToInitialize(
    props.projectPath,
    props.branch,
    currentBranch.value?.name,
  )
  if (activeBranch) {
    // The parent accepts this only while the draft branch is untouched, so an
    // explicit base-branch selection remains stable while default drafts track
    // external checkouts.
    emit('initialize:branch', activeBranch)
  }
}, { immediate: true })

function chooseProject(value: string) {
  emit('update:projectPath', value)
  projectOpen.value = false
}
</script>

<template>
  <div class="flex min-w-0 items-center gap-1">
    <Popover v-model:open="projectOpen">
      <PopoverTrigger as-child>
        <HintTooltip :label="t('sessions.launch.project')" :disabled="projectOpen">
          <button type="button" class="flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium hover:bg-muted" data-testid="launch-project">
            <Folder class="size-3.5 shrink-0 text-muted-foreground" />
            <span class="truncate">{{ selectedProject?.name ?? t('sessions.launch.chooseProject') }}</span>
            <ChevronDown class="size-3 shrink-0 text-muted-foreground" />
          </button>
        </HintTooltip>
      </PopoverTrigger>
      <PopoverContent align="start" class="w-[320px] p-1.5">
        <div class="flex items-center gap-2 border-b px-2 pb-1.5">
          <Search class="size-3.5 text-muted-foreground" />
          <input ref="projectSearch" v-model="projectQuery" class="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none" :placeholder="t('sessions.launch.searchProjects')" />
        </div>
        <div class="max-h-64 overflow-y-auto py-1">
          <button v-for="project in filteredProjects" :key="project.path" type="button" class="flex w-full items-start gap-2 rounded-md px-2 py-2 text-left hover:bg-muted" @click="chooseProject(project.path)">
            <Check class="mt-0.5 size-3.5 shrink-0" :class="project === selectedProject ? 'opacity-100' : 'opacity-0'" />
            <span class="min-w-0"><span class="block truncate text-sm">{{ project.name }}</span><span v-for="location in project.locations" :key="location" class="block truncate text-[11px] text-muted-foreground">{{ location }}</span></span>
          </button>
          <div v-if="!filteredProjects.length" class="px-3 py-5 text-center text-xs text-muted-foreground">{{ t('sessions.launch.noProjects') }}</div>
        </div>
        <div class="border-t pt-1">
          <button type="button" class="w-full rounded-md px-2 py-2 text-left text-sm hover:bg-muted" data-testid="launch-new-project" @click="projectOpen = false; emit('newProject')">{{ t('sessions.launch.newProject') }}</button>
          <button type="button" class="w-full rounded-md px-2 py-2 text-left text-sm hover:bg-muted" data-testid="launch-clone-project" @click="projectOpen = false; emit('cloneProject')">{{ t('sessions.launch.cloneProject') }}</button>
          <button type="button" class="w-full rounded-md px-2 py-2 text-left text-sm hover:bg-muted" data-testid="launch-manage-projects" @click="projectOpen = false; emit('manageProjects')">{{ t('sessions.launch.manageProjects') }}</button>
        </div>
      </PopoverContent>
    </Popover>

    <Popover v-if="runtimes.length > 1" v-model:open="runOnOpen">
      <PopoverTrigger as-child>
        <HintTooltip :label="t('sessions.launch.runOnHint')" :disabled="runOnOpen">
          <button type="button" class="flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium hover:bg-muted" data-testid="launch-run-on">
            <ServerIcon class="size-3.5 shrink-0 text-muted-foreground" />
            <span class="truncate">{{ t('sessions.launch.runOn', { machine: machines.labelOf(runtimeId) }) }}</span>
            <ChevronDown class="size-3 shrink-0 text-muted-foreground" />
          </button>
        </HintTooltip>
      </PopoverTrigger>
      <PopoverContent align="start" class="w-64 p-1.5">
        <button
          v-for="id in runtimes"
          :key="id"
          type="button"
          class="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="machines.isOffline(id)"
          :data-run-on="id"
          @click="runOnOpen = false; emit('update:runtimeId', id)"
        >
          <Check class="size-3.5 shrink-0" :class="id === runtimeId ? 'opacity-100' : 'opacity-0'" />
          <span class="min-w-0 truncate">{{ machines.describe(id) }}</span>
        </button>
      </PopoverContent>
    </Popover>

    <div v-if="projectPath && isRepo" class="flex h-8 shrink-0 items-center overflow-hidden rounded-lg border composer-narrow:min-w-0 composer-narrow:shrink border-border bg-muted/30">
      <Popover v-model:open="branchOpen">
        <PopoverTrigger as-child>
          <HintTooltip :label="t('sessions.launch.branch')" :disabled="branchOpen">
            <button type="button" class="flex h-full max-w-44 items-center composer-narrow:min-w-0 gap-1.5 px-2 text-xs hover:bg-muted">
              <GitBranch class="size-3.5 shrink-0 text-muted-foreground" />
              <span class="truncate font-mono">{{ branch || currentBranch?.name || t('sessions.launch.chooseBranch') }}</span>
              <ChevronDown class="size-3 shrink-0 text-muted-foreground" />
            </button>
          </HintTooltip>
        </PopoverTrigger>
        <PopoverContent align="start" class="w-[360px] p-1.5">
          <div class="flex items-center gap-2 border-b px-2 pb-1.5">
            <Search class="size-3.5 text-muted-foreground" />
            <input ref="branchSearch" v-model="branchQuery" class="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none" :placeholder="t('sessions.launch.searchBranches')" />
          </div>
          <div class="max-h-72 overflow-y-auto py-1">
            <div v-if="isLoading" class="px-3 py-5 text-center text-xs text-muted-foreground">{{ t('sessions.launch.loadingBranches') }}</div>
            <button v-for="item in filteredBranches" :key="item.name" type="button" class="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-muted" @click="emit('update:branch', item.name); branchOpen = false">
              <Check class="size-3.5 shrink-0" :class="item.name === branch ? 'opacity-100' : 'opacity-0'" />
              <span class="min-w-0 flex-1 truncate font-mono text-xs">{{ item.name }}</span>
              <span v-if="item.isCurrent" class="text-[10px] text-muted-foreground">{{ t('sessions.launch.current') }}</span>
              <span v-else-if="item.worktreePath" class="text-[10px] text-muted-foreground">{{ t('sessions.launch.worktreeTag') }}</span>
            </button>
          </div>
        </PopoverContent>
      </Popover>
      <span class="h-4 w-px bg-border" />
      <HintTooltip :label="t('sessions.launch.worktreeHint')">
        <label class="flex h-full shrink-0 cursor-pointer items-center gap-1.5 px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
          <Checkbox :model-value="useWorktree" @update:model-value="emit('update:useWorktree', $event === true)" />
          <span>{{ t('sessions.launch.worktree') }}</span>
        </label>
      </HintTooltip>
    </div>
  </div>
</template>
