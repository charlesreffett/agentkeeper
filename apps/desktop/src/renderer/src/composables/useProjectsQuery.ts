import { computed, ref } from 'vue'
import { useQueries, useMutation, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import { chooseFolder } from '@/composables/useFolderChooser'
import { useRuntimesStore } from '@/stores/runtimes'
import type { CloneProjectParams, CreateProjectParams, RecentProject } from '@shared/ipc-contract'
import { formatters, t } from '@/i18n'
import { LOCAL_RUNTIME_ID, runtimeOf, type RuntimeId } from '@shared/runtime-identity'

const ORDER_KEY = 'agentkeeper:project-order'

function readOrder(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(ORDER_KEY) ?? '[]') as unknown
    return Array.isArray(stored) ? stored.filter((path): path is string => typeof path === 'string') : []
  } catch {
    return []
  }
}

// Each runtime keeps the order of its own projects; only this desktop sees them side by side.
const order = ref(readOrder())

export function orderProjects(projects: RecentProject[], saved: string[]): RecentProject[] {
  const rank = new Map(saved.map((path, index) => [path, index]))
  return projects
    .map((project, index) => ({ project, index, rank: rank.get(project.path) ?? Infinity }))
    .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank))
    .map(({ project }) => project)
}

/** What removing a project deletes with it, as a sentence; empty when that is nothing. */
export async function describeProjectLosses(path: string): Promise<string> {
  try {
    const [plans, overview] = await Promise.all([window.agentkeeper.plans.list(path), window.agentkeeper.workflows.inspect(path)])
    const items = [
      ...(plans.length ? [t('shell.projects.planCount', { count: formatters.value.number(plans.length) }, plans.length)] : []),
      ...(overview.approvals.length ? [t('shell.projects.workflowCount', { count: formatters.value.number(overview.approvals.length) }, overview.approvals.length)] : []),
    ]
    return items.length ? t('shell.projects.alsoDeletes', { items: items.join(', ') }) : ''
  } catch {
    return t('shell.projects.mayDelete')
  }
}

/** Projects of every runtime in one list. */
export function useProjectsQuery() {
  const queryClient = useQueryClient()
  const runtimes = useRuntimesStore()

  const results = useQueries({
    queries: computed(() => runtimes.listed.map(({ id }) => ({
      queryKey: queryKeys.projects.list(id),
      queryFn: () => window.agentkeeper.projects.list(id),
      // Asking also makes the runtime look for remotes that changed in a terminal.
      refetchOnWindowFocus: true,
    }))),
  })

  const projects = computed(() => {
    const all = results.value.flatMap((result) => result.data ?? [])
    // With one machine its own order is the order.
    return runtimes.several ? orderProjects(all, order.value) : all
  })

  const invalidate = (runtimeId: RuntimeId) => queryClient.invalidateQueries({ queryKey: queryKeys.projects.list(runtimeId) })
  const invalidateFor = (path: string) => { void invalidate(runtimeOf(path)) }

  const { mutateAsync: add } = useMutation({
    mutationFn: (path: string) => window.agentkeeper.projects.add(path),
    onSuccess: (_project, path) => invalidateFor(path),
  })

  const { mutateAsync: remove } = useMutation({
    mutationFn: (path: string) => window.agentkeeper.projects.remove(path),
    onSuccess: (_result, path) => invalidateFor(path),
  })

  const { mutateAsync: rename } = useMutation({
    mutationFn: ({ oldPath, newName, renameDir }: { oldPath: string; newName: string; renameDir: boolean }) =>
      window.agentkeeper.projects.rename(oldPath, newName, renameDir),
    onSuccess: (_result, { oldPath }) => invalidateFor(oldPath),
  })

  const { mutateAsync: update, isPending: isUpdating } = useMutation({
    mutationFn: ({ oldPath, name, sourcePath }: { oldPath: string; name: string; sourcePath: string }) =>
      window.agentkeeper.projects.update(oldPath, name, sourcePath),
    onSuccess: (_result, { oldPath }) => invalidateFor(oldPath),
  })

  const { mutateAsync: reorder } = useMutation({
    mutationFn: async (paths: string[]) => {
      order.value = paths
      try { localStorage.setItem(ORDER_KEY, JSON.stringify(paths)) } catch { /* Kept for this window only. */ }
      const connected = new Set(runtimes.connected.map(({ id }) => id))
      const byRuntime = new Map<RuntimeId, string[]>()
      for (const path of paths) {
        const id = runtimeOf(path)
        if (connected.has(id)) byRuntime.set(id, [...(byRuntime.get(id) ?? []), path])
      }
      await Promise.all([...byRuntime].map(async ([id, own]) => {
        await window.agentkeeper.projects.reorder(id, own)
        await invalidate(id)
      }))
    },
  })

  const { mutateAsync: create, isPending: isCreating } = useMutation({
    mutationFn: (params: CreateProjectParams) => window.agentkeeper.projects.create(params),
    onSuccess: (_project, { parentDir }) => invalidateFor(parentDir),
  })

  const { mutateAsync: clone } = useMutation({
    mutationFn: (params: CloneProjectParams) => window.agentkeeper.projects.clone(params),
    onSuccess: (_project, { parentDir }) => invalidate(runtimeOf(parentDir)),
  })

  /** Resolves with the registered path, or null when the user cancelled. */
  async function pickAndAdd(runtimeId: RuntimeId = LOCAL_RUNTIME_ID): Promise<string | null> {
    const path = await chooseFolder(runtimeId, 'project')
    if (!path) return null
    const project = await add(path) as { path: string }
    return project.path
  }

  return {
    projects,
    isLoading: computed(() => results.value.some((result) => result.isLoading)),
    add,
    remove,
    rename,
    update,
    isUpdating,
    reorder,
    create,
    clone,
    isCreating,
    pickAndAdd,
  }
}
