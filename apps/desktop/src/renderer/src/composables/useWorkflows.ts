import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import { useRuntimesStore } from '@/stores/runtimes'
import { useSettingsQuery } from './useSettingsQuery'
import { LOCAL_RUNTIME_ID, runtimeOf } from '@shared/runtime-identity'
import type { WorkflowApproval } from '@shared/ipc-contract'

type GateAnswer = { runId: string; stepId: string; attempt: number; approved: boolean }

function useGateDecision() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ runId, stepId, attempt, approved }: GateAnswer) => window.agentkeeper.workflows.decide(runId, stepId, attempt, approved),
    onSettled: (_result, _error, { runId }) => {
      const runtimeId = runtimeOf(runId)
      void client.invalidateQueries({ queryKey: queryKeys.workflows.gates(runtimeId) })
      return client.invalidateQueries({ queryKey: [runtimeId, 'workflows'] })
    },
  })
}

export function useWorkflows(projectPath: MaybeRefOrGetter<string>, parentSessionId: MaybeRefOrGetter<string>, visible: MaybeRefOrGetter<boolean>) {
  const path = computed(() => toValue(projectPath))
  const client = useQueryClient()
  const queryKey = computed(() => queryKeys.workflows.overview(path.value))
  const overview = useQuery({ queryKey, queryFn: () => window.agentkeeper.workflows.inspect(path.value), enabled: () => toValue(visible), refetchInterval: 2000 })
  const refresh = () => client.invalidateQueries({ queryKey: queryKey.value })
  const start = useMutation({ mutationFn: ({ id, inputs }: { id: string; inputs: Record<string, unknown> }) => window.agentkeeper.workflows.start(path.value, id, inputs, toValue(parentSessionId)), onSuccess: refresh })
  const cancel = useMutation({ mutationFn: (id: string) => window.agentkeeper.workflows.cancel(id), onSuccess: refresh })
  const configure = useMutation({
    mutationFn: ({ id, options }: { id: string; options: WorkflowApproval | null }) => window.agentkeeper.workflows.configure(path.value, id, options),
    onSettled: refresh,
  })
  return { overview, start, decide: useGateDecision(), cancel, configure }
}

const GATE_POLL_MS = 10_000

/** Workflow steps on every connected machine that wait for a person. */
export function useWorkflowGates() {
  const runtimes = useRuntimesStore()
  const results = useQueries({
    queries: computed(() => runtimes.connected.map(({ id }) => ({
      queryKey: queryKeys.workflows.gates(id),
      queryFn: () => window.agentkeeper.workflows.gates(id),
      refetchInterval: GATE_POLL_MS,
      // A server from before automatic runs does not have this call.
      retry: false,
    }))),
  })
  const gates = computed(() => results.value.flatMap((result) => result.data ?? []).sort((a, b) => b.since - a.since))
  return { gates, decide: useGateDecision() }
}

/** Whether schedules on this computer end with the app, and whether the user was already asked about that. */
export function useScheduleLifetime(projectPath: MaybeRefOrGetter<string>) {
  const runtimes = useRuntimesStore()
  const { settings, saveSettings } = useSettingsQuery()
  const endsWithApp = computed(() => runtimeOf(toValue(projectPath)) === LOCAL_RUNTIME_ID
    && settings.value?.keepRuntimeRunning === false
    // A runtime this app did not start goes on without it.
    && runtimes.byId.get(LOCAL_RUNTIME_ID)?.background?.managed !== false)
  const shouldOffer = computed(() => endsWithApp.value && settings.value?.keepRunningOffered === false)
  const answer = (keepRuntimeRunning: boolean) => saveSettings({ keepRunningOffered: true, ...(keepRuntimeRunning ? { keepRuntimeRunning } : {}) })
  return { endsWithApp, shouldOffer, answer }
}
