import { computed, onScopeDispose, reactive, toValue, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import { t } from '@/i18n'
import { isGeneralProject, type ActionRun, type ProjectActionsState, type ResolvedProjectAction } from '@shared/ipc-contract'

export function actionLabel(action: Pick<ResolvedProjectAction, 'id' | 'label' | 'reserved'>): string {
  if (action.label) return action.label
  return action.reserved ? t(`projectActions.reserved.${action.id as 'setup' | 'dev' | 'check' | 'cleanup'}`) : action.id
}

export function isLiveRun(run: ActionRun): boolean {
  return run.status === 'running' || run.status === 'ready'
}

function realPath(value: string | null | undefined): string | null {
  return value && !isGeneralProject(value) ? value : null
}

export function useProjectActionsState(projectPath: MaybeRefOrGetter<string | null | undefined>) {
  const path = computed(() => realPath(toValue(projectPath)))
  return useQuery({
    queryKey: computed(() => queryKeys.projectActions.state(path.value)),
    queryFn: () => window.agentkeeper.projectActions.get(path.value!),
    enabled: computed(() => !!path.value),
    // The files are edited outside the app too; the loader caches by mtime.
    refetchOnWindowFocus: true,
    staleTime: 5_000,
  })
}

export function useActionRuns(worktreePath: MaybeRefOrGetter<string | null | undefined>) {
  const queryClient = useQueryClient()
  const path = computed(() => toValue(worktreePath) ?? null)
  const query = useQuery({
    queryKey: computed(() => queryKeys.projectActions.runs(path.value)),
    queryFn: () => window.agentkeeper.projectActions.listRuns({ worktreePath: path.value!, limit: 50 }),
    enabled: computed(() => !!path.value),
    refetchInterval: 10_000,
  })
  const off = window.agentkeeper.projectActions.onRunChanged((run) => {
    if (run.worktreePath !== path.value) return
    queryClient.setQueryData<ActionRun[]>(queryKeys.projectActions.runs(path.value), (prev) => {
      const list = prev ?? []
      const index = list.findIndex((r) => r.id === run.id)
      if (index < 0) return [run, ...list]
      const next = [...list]
      next[index] = run
      return next
    })
    void queryClient.invalidateQueries({ queryKey: queryKeys.projectActions.runs(path.value) })
  })
  onScopeDispose(off)
  const runs = computed<ActionRun[]>(() => query.data.value ?? [])
  const latestByAction = computed(() => {
    const map = new Map<string, ActionRun>()
    for (const run of runs.value) if (!map.has(run.actionId)) map.set(run.actionId, run)
    return map
  })
  return { runs, latestByAction, isLoading: query.isLoading }
}

// One trust dialog for the whole app; any caller can ask for it.
export const trustDialog = reactive<{
  open: boolean
  state: ProjectActionsState | null
  onTrusted: (() => void) | null
}>({ open: false, state: null, onTrusted: null })

export function requestTrust(state: ProjectActionsState, onTrusted?: () => void): void {
  trustDialog.state = state
  trustDialog.onTrusted = onTrusted ?? null
  trustDialog.open = true
}

export async function requestTrustFor(projectPath: string, onTrusted?: () => void): Promise<void> {
  const state = await window.agentkeeper.projectActions.get(projectPath)
  if (state.trust === 'untrusted') requestTrust(state, onTrusted)
}

export function useProjectActionMutations() {
  const queryClient = useQueryClient()
  const refreshState = (state: ProjectActionsState) =>
    queryClient.setQueryData(queryKeys.projectActions.state(state.projectPath), state)

  const run = useMutation({
    mutationFn: async (input: { projectPath: string; worktreePath: string | null; actionId: string }) => {
      const result = await window.agentkeeper.projectActions.run({ ...input })
      if (result.status === 'untrusted') {
        refreshState(result.state)
        requestTrust(result.state, () => { void run.mutateAsync(input) })
      }
      return result
    },
  })
  const cancel = useMutation({
    mutationFn: (runId: string) => window.agentkeeper.projectActions.cancel(runId),
  })
  const trust = useMutation({
    mutationFn: ({ projectPath, hash }: { projectPath: string; hash: string }) =>
      window.agentkeeper.projectActions.trust(projectPath, hash),
    onSuccess: refreshState,
  })
  const revoke = useMutation({
    mutationFn: (projectPath: string) => window.agentkeeper.projectActions.revokeTrust(projectPath),
    onSuccess: refreshState,
  })
  const save = useMutation({
    mutationFn: ({ projectPath, file, text }: { projectPath: string; file: 'project' | 'local'; text: string }) =>
      window.agentkeeper.projectActions.saveFile(projectPath, file, text),
    onSuccess: (result) => { if (result.ok) refreshState(result.state) },
  })
  return { run, cancel, trust, revoke, save }
}
