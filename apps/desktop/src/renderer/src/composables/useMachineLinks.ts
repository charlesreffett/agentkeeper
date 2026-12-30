import { computed, ref, watch, type Ref } from 'vue'
import type { LinkTarget, MachineLinkRequest, PeerState } from '@shared/machine-links'
import type { RuntimeId } from '@shared/runtime-identity'
import { ipcErrorMessage } from '@/lib/ipcError'

function usePeer(runtimeId: Ref<RuntimeId>) {
  const state = ref<PeerState>()
  const error = ref('')
  const endpoint = ref('')
  const projectIds = ref<string[]>([])
  const execution = ref(false)
  const refresh = ref(0)

  watch([runtimeId, refresh], async ([id], _, onCleanup) => {
    let stale = false
    onCleanup(() => { stale = true })
    state.value = undefined
    error.value = ''
    endpoint.value = ''
    projectIds.value = []
    execution.value = false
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
      ...(grant && execution.value ? { execution: true } : {}),
      projectIds: grant ? [...projectIds.value] : [],
    }
  }

  const ready = computed(() => !!endpoint.value.trim() && (!execution.value || (state.value?.executionEnabled && projectIds.value.length > 0)))
  return { state, error, endpoint, projectIds, execution, ready, target, reload: () => refresh.value++ }
}

export function useMachineLinks(connected: Ref<RuntimeId[]>) {
  const sourceId = ref('')
  const destinationId = ref('')
  const source = usePeer(sourceId)
  const destination = usePeer(destinationId)
  const reverse = ref(false)
  const approved = ref(false)
  const busy = ref(false)
  const error = ref('')
  const notice = ref<'' | 'reverseFailed' | 'unconfirmed' | 'bothLinked' | 'linked'>('')
  const destinations = computed(() => connected.value.filter(id => id !== sourceId.value))

  watch(connected, ids => {
    if (!ids.includes(sourceId.value)) sourceId.value = ids[0] ?? ''
    if (!ids.includes(destinationId.value)) destinationId.value = ''
  }, { immediate: true })

  watch(sourceId, () => {
    destinationId.value = ''
    error.value = notice.value = ''
  }, { flush: 'sync' })

  watch(destinationId, () => {
    reverse.value = false
    source.projectIds.value = []
    source.execution.value = false
    source.endpoint.value = source.state.value?.endpoint ?? ''
    error.value = notice.value = ''
  }, { flush: 'sync' })

  watch(reverse, () => { source.execution.value = false }, { flush: 'sync' })

  watch([source.execution, destination.execution, source.state, destination.state, reverse, source.endpoint, destination.endpoint,
    source.projectIds, destination.projectIds], () => { approved.value = false }, { deep: true, flush: 'sync' })

  const samePeer = computed(() => !!source.state.value && source.state.value.identity.peerId === destination.state.value?.identity.peerId)
  const canLink = computed(() => !!source.state.value && !!destination.state.value && !samePeer.value
    && destination.ready.value && (!reverse.value || source.ready.value)
    && approved.value && !busy.value)

  async function run(request: MachineLinkRequest) {
    if (busy.value) return
    busy.value = true
    notice.value = error.value = ''
    const original = source.state.value
    try {
      const result = await window.agentkeeper.machineLinks.request(request)
      if (source.state.value !== original) return
      source.state.value = result.state
      if (request.kind === 'link') destinationId.value = ''
      if (result.reverseFailed) notice.value = 'reverseFailed'
      else if (result.revocationUnconfirmed) notice.value = 'unconfirmed'
      else if (request.kind === 'link') notice.value = request.reverse ? 'bothLinked' : 'linked'
    } catch (cause) {
      if (source.state.value === original) error.value = ipcErrorMessage(cause)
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

  function act(kind: 'test' | 'revoke' | 'forget', linkId: string) {
    return run({ kind, linkId, runtimeId: sourceId.value })
  }

  return { sourceId, destinationId, source, destination, destinations, reverse, approved, samePeer, busy, error, notice, canLink, refresh, link, act }
}
