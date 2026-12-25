import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useQuery, useMutation, useQueryClient } from '@tanstack/vue-query'
import type { DiffSource } from '@shared/diffs'
import { queryKeys } from '@/lib/queryKeys'
export function useDiff(worktree: MaybeRefOrGetter<string>, source: MaybeRefOrGetter<DiffSource>) {
  return useQuery({ queryKey: computed(() => queryKeys.diffs.source(toValue(worktree), toValue(source))), enabled: computed(() => !!toValue(worktree)), queryFn: () => window.agentkeeper.diffs.get(toValue(worktree), JSON.parse(JSON.stringify(toValue(source)))) })
}
export function useDiffTurns(worktree: MaybeRefOrGetter<string>, poll: () => boolean = () => true) {
  return useQuery({ queryKey: computed(() => queryKeys.diffs.turns(toValue(worktree))), enabled: computed(() => !!toValue(worktree)), queryFn: () => window.agentkeeper.diffs.turns(toValue(worktree)), refetchInterval: () => poll() ? 5000 : false })
}
export function useDiffCommits(worktree: MaybeRefOrGetter<string>) {
  return useQuery({ queryKey: computed(() => queryKeys.diffs.commits(toValue(worktree))), enabled: computed(() => !!toValue(worktree)), queryFn: () => window.agentkeeper.diffs.commits(toValue(worktree)) })
}

export function useRevertTurn(worktree: MaybeRefOrGetter<string>) {
  const client = useQueryClient()
  return useMutation({ mutationFn: ({ agent, turn }: { agent: string; turn: number }) => window.agentkeeper.diffs.revert(toValue(worktree), agent, turn), onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.diffs.all(toValue(worktree)) }) })
}
