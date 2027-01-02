import { computed } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { CreatePairingCodeInput, IssueRemoteTokenInput, RemoteClient, RemoteEndpointSettings } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { queryKeys } from '@/lib/queryKeys'

// Listener state changes outside this view too, for example when a token expires.
const POLL_MS = 5_000

export function useRemoteState(runtimeId: RuntimeId) {
  const query = useQuery({
    queryKey: queryKeys.remote.state(runtimeId),
    queryFn: () => window.agentkeeper.remote.getState(runtimeId),
    refetchInterval: POLL_MS,
  })
  return { state: query.data, error: query.error }
}

export function useRemoteEndpoint(runtimeId: RuntimeId, client: RemoteClient) {
  const queryClient = useQueryClient()
  const { state } = useRemoteState(runtimeId)
  const configure = useMutation({
    mutationFn: (next: RemoteEndpointSettings) =>
      // Plain copy: reactive objects can't cross IPC.
      window.agentkeeper.remote.configure(runtimeId, client, JSON.parse(JSON.stringify(next)) as RemoteEndpointSettings),
    onSuccess: (next) => queryClient.setQueryData(queryKeys.remote.state(runtimeId), next),
  })
  return {
    // Compared as text: polling must not reset a form that is being edited.
    settings: computed<RemoteEndpointSettings | undefined>((previous) => {
      const next = state.value?.settings[client]
      return previous && JSON.stringify(previous) === JSON.stringify(next) ? previous : next
    }),
    plainHttpAllowed: computed(() => state.value?.plainHttpAllowed === true),
    status: computed(() => state.value?.[client]),
    interfaces: computed(() => state.value?.interfaces ?? []),
    certificatePath: computed(() => state.value?.certificatePath ?? null),
    configure,
  }
}

export function useRegenerateCertificate(runtimeId: RuntimeId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => window.agentkeeper.remote.regenerateCertificate(runtimeId),
    onSuccess: (next) => queryClient.setQueryData(queryKeys.remote.state(runtimeId), next),
  })
}

export function useRelay(runtimeId: RuntimeId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (link: string | null) => window.agentkeeper.remote.setRelay(runtimeId, link),
    onSuccess: (next) => queryClient.setQueryData(queryKeys.remote.state(runtimeId), next),
    // The link lets anyone use the relay.
    gcTime: 0,
  })
}

export function useRemoteTokens(runtimeId: RuntimeId) {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.remote.all(runtimeId) })
  const query = useQuery({
    queryKey: queryKeys.remote.tokens(runtimeId),
    queryFn: () => window.agentkeeper.remote.listTokens(runtimeId),
    refetchInterval: POLL_MS,
  })
  const issue = useMutation({
    mutationFn: (input: IssueRemoteTokenInput) =>
      window.agentkeeper.remote.issueToken(runtimeId, JSON.parse(JSON.stringify(input)) as IssueRemoteTokenInput),
    onSuccess: refresh,
    // The result holds the secret; don't keep it once the view lets go of it.
    gcTime: 0,
  })
  const revoke = useMutation({ mutationFn: (id: string) => window.agentkeeper.remote.revokeToken(runtimeId, id), onSuccess: refresh })
  return { tokens: query.data, issue, revoke }
}

export function useRemoteDevices(runtimeId: RuntimeId) {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.remote.all(runtimeId) })
  const query = useQuery({
    queryKey: queryKeys.remote.devices(runtimeId),
    queryFn: () => window.agentkeeper.remote.listDevices(runtimeId),
    refetchInterval: POLL_MS,
    // While someone pairs, they are looking at the other device.
    refetchIntervalInBackground: true,
  })
  const pair = useMutation({
    mutationFn: (input: CreatePairingCodeInput) =>
      window.agentkeeper.remote.createPairingCode(runtimeId, JSON.parse(JSON.stringify(input)) as CreatePairingCodeInput),
    onSuccess: refresh,
    // The link is a secret until it is used.
    gcTime: 0,
  })
  const cancel = useMutation({ mutationFn: (id: string) => window.agentkeeper.remote.cancelPairingCode(runtimeId, id), onSuccess: refresh })
  const revoke = useMutation({ mutationFn: (id: string) => window.agentkeeper.remote.revokeDevice(runtimeId, id), onSuccess: refresh })
  return { devices: query.data, pair, cancel, revoke }
}

export function useRemoteAudit(runtimeId: RuntimeId) {
  const query = useQuery({
    queryKey: queryKeys.remote.audit(runtimeId),
    queryFn: () => window.agentkeeper.remote.listAudit(runtimeId, 100),
    refetchInterval: POLL_MS,
  })
  return { entries: query.data }
}
