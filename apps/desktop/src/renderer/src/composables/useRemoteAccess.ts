import { computed } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { CreatePairingCodeInput, IssueRemoteTokenInput, RemoteClient, RemoteEndpointSettings } from '@shared/ipc-contract'
import { queryKeys } from '@/lib/queryKeys'

// Listener state changes outside this view too, for example when a token expires.
const POLL_MS = 5_000

export function useRemoteState() {
  const query = useQuery({
    queryKey: queryKeys.remote.state(),
    queryFn: () => window.agentkeeper.remote.getState(),
    refetchInterval: POLL_MS,
  })
  return { state: query.data, error: query.error }
}

export function useRemoteEndpoint(client: RemoteClient) {
  const queryClient = useQueryClient()
  const { state } = useRemoteState()
  const configure = useMutation({
    mutationFn: (next: RemoteEndpointSettings) =>
      // Plain copy: reactive objects can't cross IPC.
      window.agentkeeper.remote.configure(client, JSON.parse(JSON.stringify(next)) as RemoteEndpointSettings),
    onSuccess: (next) => queryClient.setQueryData(queryKeys.remote.state(), next),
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

export function useRegenerateCertificate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => window.agentkeeper.remote.regenerateCertificate(),
    onSuccess: (next) => queryClient.setQueryData(queryKeys.remote.state(), next),
  })
}

export function useRemoteTokens() {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.remote.all() })
  const query = useQuery({
    queryKey: queryKeys.remote.tokens(),
    queryFn: () => window.agentkeeper.remote.listTokens(),
    refetchInterval: POLL_MS,
  })
  const issue = useMutation({
    mutationFn: (input: IssueRemoteTokenInput) =>
      window.agentkeeper.remote.issueToken(JSON.parse(JSON.stringify(input)) as IssueRemoteTokenInput),
    onSuccess: refresh,
    // The result holds the secret; don't keep it once the view lets go of it.
    gcTime: 0,
  })
  const revoke = useMutation({ mutationFn: (id: string) => window.agentkeeper.remote.revokeToken(id), onSuccess: refresh })
  return { tokens: query.data, issue, revoke }
}

export function useRemoteDevices() {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.remote.all() })
  const query = useQuery({
    queryKey: queryKeys.remote.devices(),
    queryFn: () => window.agentkeeper.remote.listDevices(),
    refetchInterval: POLL_MS,
    // While someone pairs, they are looking at the other device.
    refetchIntervalInBackground: true,
  })
  const pair = useMutation({
    mutationFn: (input: CreatePairingCodeInput) =>
      window.agentkeeper.remote.createPairingCode(JSON.parse(JSON.stringify(input)) as CreatePairingCodeInput),
    onSuccess: refresh,
    // The link is a secret until it is used.
    gcTime: 0,
  })
  const cancel = useMutation({ mutationFn: (id: string) => window.agentkeeper.remote.cancelPairingCode(id), onSuccess: refresh })
  const revoke = useMutation({ mutationFn: (id: string) => window.agentkeeper.remote.revokeDevice(id), onSuccess: refresh })
  return { devices: query.data, pair, cancel, revoke }
}

export function useRemoteAudit() {
  const query = useQuery({
    queryKey: queryKeys.remote.audit(),
    queryFn: () => window.agentkeeper.remote.listAudit(100),
    refetchInterval: POLL_MS,
  })
  return { entries: query.data }
}
