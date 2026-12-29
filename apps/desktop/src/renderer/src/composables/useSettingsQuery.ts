import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useQuery, useMutation, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import type { RuntimeId } from '@shared/runtime-identity'
import type { ClientSettings, RuntimeSettings } from '@shared/settings-ownership'

/** Settings of this app window, the same whichever runtimes are connected. */
export function useSettingsQuery() {
  const queryClient = useQueryClient()

  const { data: settings, isLoading } = useQuery({
    queryKey: queryKeys.settings.client(),
    queryFn: () => window.agentkeeper.settings.get(),
    staleTime: 0,
  })

  function invalidateAll() {
    void queryClient.invalidateQueries({ queryKey: queryKeys.settings.client() })
  }

  const { mutateAsync: saveSettings } = useMutation({
    mutationFn: (settings: Partial<ClientSettings>) => window.agentkeeper.settings.set(settings),
    onSuccess: (saved, patch) => {
      if (patch.shortcuts !== undefined) queryClient.setQueryData(queryKeys.settings.client(), saved)
      invalidateAll()
    },
  })

  return { settings, isLoading, invalidateAll, saveSettings }
}

/** Settings one runtime keeps for its own sessions. */
export function useRuntimeSettings(runtimeId: MaybeRefOrGetter<RuntimeId>) {
  const queryClient = useQueryClient()
  const key = computed(() => queryKeys.settings.runtime(toValue(runtimeId)))
  const { data: settings, isLoading, error } = useQuery({
    queryKey: key,
    queryFn: () => window.agentkeeper.settings.getRuntime(toValue(runtimeId)),
    staleTime: 0,
  })

  // The runtime is fixed when a save starts, so one that is still queued when
  // the user picks another machine lands where it was made.
  const { mutateAsync: save } = useMutation({
    mutationFn: ({ target, patch }: { target: RuntimeId; patch: Partial<RuntimeSettings> }) =>
      // Entries read from the query are reactive proxies, which IPC cannot clone.
      window.agentkeeper.settings.setRuntime(target, JSON.parse(JSON.stringify(patch)) as Partial<RuntimeSettings>),
    onSuccess: (_result, { target }) => queryClient.invalidateQueries({ queryKey: queryKeys.settings.runtime(target) }),
  })
  const saveSettings = (patch: Partial<RuntimeSettings>, target = toValue(runtimeId)) => save({ target, patch })

  return { settings, isLoading, error, saveSettings }
}
