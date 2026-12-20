import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import type { LiveSessionStatus, TranscriptEvent } from '@shared/ipc-contract'
import { codexSubagentEvents, codexSubagentStatus, isSubagentEvent, mergeSubagentEvents, subagentStatus } from '@shared/subagents'
import { queryKeys } from '@/lib/queryKeys'
import type { AgentTarget } from '@/lib/sessionRail'
import { useSessionStore } from '@/stores/sessions'

/** One agent of the current session, or a subagent one of them started. */
export function useAgentTranscript(target: MaybeRefOrGetter<AgentTarget>) {
  const store = useSessionStore()
  const session = computed(() => store.currentSession)
  const agent = computed(() => session.value?.agents.find((agent) => agent.localId === toValue(target).agentLocalId) ?? null)
  const harnessId = computed(() => agent.value?.harnessId ?? session.value?.harnessId ?? null)
  const toolUseId = computed(() => toValue(target).subagent?.toolUseId ?? null)
  const stream = computed(() => session.value?.agentEvents[toValue(target).agentLocalId] ?? [])

  const status = computed<LiveSessionStatus>(() => {
    const own = agent.value?.status ?? 'inactive'
    if (toolUseId.value && harnessId.value === 'codex') return codexSubagentStatus(stream.value, toolUseId.value, own)
    return toolUseId.value ? subagentStatus(stream.value, toolUseId.value, own) : own
  })
  const running = computed(() => status.value === 'running' || status.value === 'starting')

  const saved = useQuery({
    queryKey: computed(() => queryKeys.sessions.subagent(toValue(target).agentLocalId, toolUseId.value ?? '')),
    queryFn: async () => {
      const cwd = session.value?.worktreePath ?? session.value?.projectPath ?? null
      // Switching the model or harness leaves earlier work in an earlier transcript.
      const runs = [...(agent.value?.transcriptHistory ?? []), { harnessId: harnessId.value, sdkSessionId: agent.value?.sdkSessionId }]
      for (const run of runs.reverse()) {
        if (!run.sdkSessionId || !run.harnessId) continue
        const events = await window.agentkeeper.sessions.readSubagent(cwd, run.sdkSessionId, toolUseId.value!, run.harnessId)
        if (events) return events
      }
      return null
    },
    enabled: computed(() => !!toolUseId.value && !!agent.value && harnessId.value !== 'codex'),
    // The file appears a moment after the agent starts.
    refetchInterval: (query) => (running.value && !query.state.data ? 1000 : false),
    staleTime: 0,
    gcTime: 0,
  })

  const events = computed<TranscriptEvent[]>(() => {
    const id = toolUseId.value
    if (!id) return stream.value.filter((event) => !isSubagentEvent(event))
    if (harnessId.value === 'codex') return codexSubagentEvents(stream.value, id)
    return mergeSubagentEvents(saved.data.value ?? [], stream.value.filter((event) => isSubagentEvent(event) && event.parentToolUseId === id))
  })

  return { session, agent, harnessId, status, running, events, loading: computed(() => !!toolUseId.value && saved.isLoading.value) }
}
