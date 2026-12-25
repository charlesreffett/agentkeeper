import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { PolicyRule } from '@shared/ipc-contract'
import { runtimeOf, type ProjectScope } from '@shared/runtime-identity'
import { queryKeys } from '@/lib/queryKeys'

export function usePolicyFile(scope: 'global' | 'project', target: MaybeRefOrGetter<ProjectScope | null>) {
  const queryClient = useQueryClient()
  const enabled = computed(() => !!toValue(target))
  const query = useQuery({
    queryKey: computed(() => queryKeys.policy.file(scope, toValue(target) ?? '')),
    queryFn: () => window.agentkeeper.policy.get(scope, toValue(target)!),
    enabled,
  })
  const save = useMutation({
    mutationFn: (rules: PolicyRule[]) =>
      // Plain copies: reactive arrays can't cross IPC.
      window.agentkeeper.policy.save(scope, toValue(target)!, JSON.parse(JSON.stringify(rules)) as PolicyRule[]),
    onSuccess: (file) => queryClient.setQueryData(queryKeys.policy.file(scope, toValue(target)!), file),
  })
  return { file: query.data, isLoading: query.isLoading, error: query.error, save }
}

export function useAddPolicyRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ scope, target, rule }: { scope: 'global' | 'project'; target: ProjectScope; rule: PolicyRule }) =>
      window.agentkeeper.policy.addRule(scope, target, JSON.parse(JSON.stringify(rule)) as PolicyRule),
    onSuccess: (_result, { target }) => queryClient.invalidateQueries({ queryKey: queryKeys.policy.all(runtimeOf(target)) }),
  })
}

export function useTestPolicyCommand() {
  return useMutation({
    mutationFn: ({ command, target }: { command: string; target: ProjectScope }) =>
      window.agentkeeper.policy.test(command, target),
  })
}
