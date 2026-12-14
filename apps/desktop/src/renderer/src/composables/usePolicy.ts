import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { PolicyRule } from '@shared/ipc-contract'
import { queryKeys } from '@/lib/queryKeys'

export function usePolicyFile(scope: 'global' | 'project', projectPath: MaybeRefOrGetter<string | null>) {
  const queryClient = useQueryClient()
  const enabled = computed(() => scope === 'global' || !!toValue(projectPath))
  const query = useQuery({
    queryKey: computed(() => queryKeys.policy.file(scope, toValue(projectPath))),
    queryFn: () => window.agentkeeper.policy.get(scope, toValue(projectPath)),
    enabled,
  })
  const save = useMutation({
    mutationFn: (rules: PolicyRule[]) =>
      // Plain copies: reactive arrays can't cross IPC.
      window.agentkeeper.policy.save(scope, toValue(projectPath), JSON.parse(JSON.stringify(rules)) as PolicyRule[]),
    onSuccess: (file) => queryClient.setQueryData(queryKeys.policy.file(scope, toValue(projectPath)), file),
  })
  return { file: query.data, isLoading: query.isLoading, error: query.error, save }
}

export function useAddPolicyRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ scope, projectPath, rule }: { scope: 'global' | 'project'; projectPath: string | null; rule: PolicyRule }) =>
      window.agentkeeper.policy.addRule(scope, projectPath, JSON.parse(JSON.stringify(rule)) as PolicyRule),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.policy.all() }),
  })
}

export function useTestPolicyCommand() {
  return useMutation({
    mutationFn: ({ command, projectPath }: { command: string; projectPath: string | null }) =>
      window.agentkeeper.policy.test(command, projectPath),
  })
}
