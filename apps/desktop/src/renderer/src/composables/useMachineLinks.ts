import { computed, ref, watch, type Ref } from 'vue'
import type { LinkTarget, MachineLinkRequest, PeerState } from '@shared/machine-links'
import type { RuntimeId } from '@shared/runtime-identity'
import { ipcErrorMessage } from '@/lib/ipcError'

function usePeer(runtimeId: Ref<RuntimeId>) {
  const state = ref<PeerState>()
  const error = ref('')
  const access = ref<'full' | 'read' | 'edit'>('read')
  const shared = ref(false)
  const delegate = ref(false)
  const endpoint = ref('')
  const projectIds = ref<string[]>([])
  const allProjects = ref(true)
  // Snapshot the projects shown during setup. Future projects need a new grant.
  const scope = computed(() => (state.value?.projects ?? [])
    .filter(project => allProjects.value || projectIds.value.includes(project.id))
    .map(project => project.id))
  const refresh = ref(0)

  watch([runtimeId, refresh], async ([id], [previousId], onCleanup) => {
    let stale = false
    onCleanup(() => { stale = true })
    state.value = undefined
    error.value = ''
    endpoint.value = ''
    if (previousId !== id) {
      access.value = 'read'
      shared.value = delegate.value = false
      projectIds.value = []
      allProjects.value = true
    }
    if (!id) return
    try {
      const result = await window.agentkeeper.machineLinks.request({ kind: 'list', runtimeId: id })
      if (stale) return
      state.value = result.state
      endpoint.value = result.state.endpoint
    } catch (cause) {
      if (!stale) error.value = ipcErrorMessage(cause)
    }
  }, { immediate: true, flush: 'sync' })

  function target(peer: PeerState, grant: boolean): LinkTarget {
    return {
      runtimeId: runtimeId.value,
      peerId: peer.identity.peerId,
      endpoint: grant ? endpoint.value.trim() : peer.endpoint,
      ...(grant ? { execution: true } : {}),
      ...(grant && peer.workerPolicy ? { policy: {
        ...(peer.workerAccess && { access: access.value }), shared: shared.value,
        delegate: delegate.value && (!peer.workerAccess || access.value === 'full'),
      } } : {}),
      projectIds: grant ? [...scope.value] : [],
    }
  }

  const validScope = computed(() => scope.value.length > 0 && scope.value.length <= 128)
  const ready = computed(() => !!endpoint.value.trim() && validScope.value)
  return { state, error, access, shared, delegate, endpoint, projectIds, allProjects, validScope, ready, target, reload: () => refresh.value++ }
}

export function useMachineLinks(connected: Ref<RuntimeId[]>, selected: Ref<RuntimeId>) {
  const sourceId = computed(() => connected.value.includes(selected.value) ? selected.value : '')
  const destinationId = ref('')
  const source = usePeer(sourceId)
  const destination = usePeer(destinationId)
  const reverse = ref(false)
  const busy = ref(false)
  const error = ref('')
  const notice = ref<'' | 'reverseFailed' | 'unconfirmed' | 'bothLinked' | 'linked'>('')
  const destinations = computed(() => connected.value.filter(id => id !== sourceId.value))

  watch(connected, ids => {
    if (!ids.includes(destinationId.value)) destinationId.value = ''
  }, { immediate: true })

  watch(sourceId, () => {
    destinationId.value = ''
    error.value = notice.value = ''
  }, { flush: 'sync' })

  watch(destinationId, () => {
    reverse.value = false
    source.access.value = 'read'
    source.shared.value = source.delegate.value = false
    source.projectIds.value = []
    source.allProjects.value = true
    source.endpoint.value = source.state.value?.endpoint ?? ''
    error.value = notice.value = ''
  }, { flush: 'sync' })

  watch(reverse, () => {
    source.allProjects.value = true
    source.projectIds.value = []
    source.endpoint.value = source.state.value?.endpoint ?? ''
  }, { flush: 'sync' })

  // Prefer an address on a network both peers report. Never switch the
  // interface of a live listener or overwrite a manually edited address.
  watch([source.state, destination.state, reverse], () => {
    for (const [local, remote] of [[destination, source], [source, destination]] as const) {
      const state = local.state.value
      if (!state || state.listening || local.endpoint.value !== state.endpoint || (local === source && !reverse.value)) continue
      const address = state.addresses?.find(ip => /^([0-9]{1,3}\.){3}[0-9]{1,3}$/.test(ip) &&
        remote.state.value?.addresses?.some(other => other.startsWith(ip.slice(0, ip.lastIndexOf('.') + 1))))
      if (address) {
        const url = new URL(state.endpoint)
        url.hostname = address
        local.endpoint.value = url.origin
      }
    }
  })
  const enabled = computed(() => source.state.value?.executionEnabled === true &&
    destination.state.value?.executionEnabled === true)
  const samePeer = computed(() => !!source.state.value && source.state.value.identity.peerId === destination.state.value?.identity.peerId)
  // A local Forget can leave a live inbound grant on the destination.
  // Match the exact peer identities, never labels or addresses.
  const outbound = computed(() => source.state.value?.links.find(link =>
    link.direction === 'outbound' && link.status !== 'revoked' &&
    link.peer.peerId === destination.state.value?.identity.peerId))
  const remainingGrant = computed(() => outbound.value ? undefined : destination.state.value?.links.find(link =>
    link.direction === 'inbound' && link.status !== 'revoked' &&
    link.peer.peerId === source.state.value?.identity.peerId))
  const canLink = computed(() => !!source.state.value && !!destination.state.value && !samePeer.value
    && !outbound.value && !remainingGrant.value && destination.ready.value && (!reverse.value || source.ready.value)
    && enabled.value && !busy.value)

  async function run(request: MachineLinkRequest) {
    if (busy.value || !sourceId.value) return
    busy.value = true
    notice.value = error.value = ''
    const owner = request.kind !== 'link' && request.runtimeId === destinationId.value ? destination : source
    const refreshDestination = request.kind === 'revoke' && owner === source && outbound.value?.id === request.linkId
    let original = owner.state.value
    try {
      let result = await window.agentkeeper.machineLinks.request(request)
      if (request.kind === 'revoke' && !result.revocationUnconfirmed &&
          result.state.links.some(link => link.id === request.linkId && link.status === 'revoked')) {
        // Keep the revoked record visible if cleanup fails. Use the original
        // runtime and grant even if the user switches settings during the RPC.
        if (owner.state.value === original) {
          owner.state.value = result.state
          original = owner.state.value
        }
        result = await window.agentkeeper.machineLinks.request({ ...request, kind: 'forget' })
      }
      if (owner.state.value !== original) return
      // A source-side revoke may also have revoked the destination's copy.
      owner.state.value = result.state
      if (refreshDestination) destination.reload()
      if (request.kind === 'link') destinationId.value = ''
      if (result.reverseFailed) notice.value = 'reverseFailed'
      else if (result.revocationUnconfirmed) notice.value = 'unconfirmed'
      else if (request.kind === 'link') notice.value = request.reverse ? 'bothLinked' : 'linked'
    } catch (cause) {
      if (owner.state.value === original) error.value = ipcErrorMessage(cause)
    } finally {
      busy.value = false
    }
  }

  function refresh() {
    error.value = notice.value = ''
    source.reload()
    if (destinationId.value) destination.reload()
  }

  function link() {
    if (!canLink.value || !source.state.value || !destination.state.value) return
    return run({
      kind: 'link', reverse: reverse.value,
      source: source.target(source.state.value, reverse.value),
      destination: destination.target(destination.state.value, true),
    })
  }

  function removeRemainingGrant() {
    const grant = remainingGrant.value
    if (!grant || !destinationId.value || samePeer.value) return
    return run({ kind: 'revoke', runtimeId: destinationId.value, linkId: grant.id })
  }

  function act(action: 'test' | 'remove', linkId: string) {
    const kind = action === 'remove' ? 'revoke' : 'test'
    return run({ kind, linkId, runtimeId: sourceId.value })
  }

  return { sourceId, destinationId, source, destination, destinations, outbound, remainingGrant, removeRemainingGrant, reverse, enabled, samePeer, busy, error, notice, canLink, refresh, link, act }
}
