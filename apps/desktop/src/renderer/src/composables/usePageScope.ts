import { computed, ref, watch, type Ref } from 'vue'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useRuntimesStore } from '@/stores/runtimes'
import { isRuntimeRef, LOCAL_RUNTIME_ID, runtimeOf, scopeProject, scopeRef, type ProjectScope, type RuntimeId } from '@shared/runtime-identity'
import { projectColor } from '@/lib/projectColor'
import { t } from '@/i18n'

/** Every runtime and project. Any other scope is a `ProjectScope`: a project, or what one runtime keeps outside projects. */
export const SCOPE_ALL = 'all'

export type PageScope = typeof SCOPE_ALL | ProjectScope

export interface ScopeOption {
  value: PageScope
  label: string
  kind: 'all' | 'global' | 'project' | 'new'
  color?: string
  path?: string
  /** Set when there is more than one machine. */
  machine?: string
}

export interface PageScopeConfig {
  /** Show the "Global" (scope: 'global') option — for pages that split
   *  global vs project items (roles, agencies, skills, commands, settings). */
  includeGlobal?: boolean
  /** Initial scope when nothing is persisted. Defaults to Global when the
   *  page splits global/project, otherwise All. */
  defaultScope?: PageScope
}

const STORAGE_PREFIX = 'scope.' // i18n-ignore: storage key

function readStored(pageId: string): PageScope | null {
  try {
    return localStorage.getItem(STORAGE_PREFIX + pageId)
  } catch {
    return null
  }
}

function writeStored(pageId: string, value: PageScope): void {
  try {
    localStorage.setItem(STORAGE_PREFIX + pageId, value)
  } catch {
    // localStorage unavailable — scope stays session-only.
  }
}

/**
 * Per-page context scope, persisted to localStorage keyed by `pageId`.
 * Replaces the app-wide focused-project knob: each page owns its own filter.
 */
export function usePageScope(pageId: string, config: PageScopeConfig = {}) {
  const { includeGlobal = false } = config
  const defaultScope = config.defaultScope ?? (includeGlobal ? scopeRef(LOCAL_RUNTIME_ID, null) : SCOPE_ALL)

  const { projects, pickAndAdd } = useProjectsQuery()
  const runtimes = useRuntimesStore()
  const machine = (ref: string) => runtimes.machineOf(ref) ?? undefined

  const scope: Ref<PageScope> = ref(readStored(pageId) ?? defaultScope)

  watch(scope, (v) => writeStored(pageId, v))

  function setScope(next: PageScope): void {
    scope.value = next
  }

  /** Add a project folder, then switch scope to it. */
  async function pickAndAdd_(): Promise<void> {
    const added = await pickAndAdd(runtimeId.value ?? LOCAL_RUNTIME_ID)
    if (added) setScope(added)
  }

  const options = computed<ScopeOption[]>(() => {
    const opts: ScopeOption[] = [{ value: SCOPE_ALL, label: t('shell.scope.all'), kind: 'all' }]
    if (includeGlobal) {
      for (const { id } of runtimes.listed) {
        const value = scopeRef(id, null)
        opts.push({ value, label: t('shell.scope.global'), kind: 'global', machine: machine(value) })
      }
    }
    for (const p of [...projects.value].sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))) {
      opts.push({ value: p.path, label: p.name, kind: 'project', color: projectColor(p.name), path: p.path, machine: machine(p.path) })
    }
    opts.push({ value: '__new__', label: t('shell.scope.newProject'), kind: 'new' })
    return opts
  })

  const isAll = computed(() => scope.value === SCOPE_ALL)
  const isGlobal = computed(() => isRuntimeRef(scope.value) && scopeProject(scope.value) === null)
  const isProject = computed(
    () => !isAll.value && !isGlobal.value,
  )

  /** The machine the page is about, or null when it shows all of them. */
  const runtimeId = computed<RuntimeId | null>(() => (isRuntimeRef(scope.value) ? runtimeOf(scope.value) : null))
  /** What scoped lists load, or null for All. */
  const listScope = computed<ProjectScope | null>(() => (isRuntimeRef(scope.value) ? scope.value : null))
  /** Where new items go. All has no machine of its own, so they are created on this computer. */
  const writeScope = computed<ProjectScope>(() => listScope.value ?? scopeRef(LOCAL_RUNTIME_ID, null))

  // A scope can name a project or connection that no longer exists.
  watch(() => [runtimes.list, projects.value] as const, () => {
    if (runtimeId.value && runtimes.list.length && !runtimes.byId.has(runtimeId.value)) setScope(defaultScope)
  }, { immediate: true })

  const currentProject = computed(() =>
    isProject.value ? projects.value.find((p) => p.path === scope.value) ?? null : null,
  )

  const label = computed(() => {
    if (isAll.value) return t('shell.scope.all')
    const name = isGlobal.value ? t('shell.scope.global') : currentProject.value?.name ?? t('shell.scope.all')
    return [name, runtimes.machineOf(scope.value)].filter(Boolean).join(' · ')
  })

  const color = computed(() =>
    isProject.value && currentProject.value ? projectColor(currentProject.value.name) : null,
  )


  return {
    scope,
    setScope,
    options,
    pickAndAdd: pickAndAdd_,
    isAll,
    isGlobal,
    isProject,
    currentProject,
    label,
    color,
    runtimeId,
    listScope,
    writeScope,
  }
}
