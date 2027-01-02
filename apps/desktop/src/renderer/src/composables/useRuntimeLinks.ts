import { computed, reactive, ref, watch } from 'vue'
import { useQueries, useQueryClient } from '@tanstack/vue-query'
import type { LinkUpdate, MachineLinkResponse, PeerState } from '@shared/machine-links'
import type { RuntimeId } from '@shared/runtime-identity'
import { ipcErrorMessage } from '@/lib/ipcError'
import { queryKeys } from '@/lib/queryKeys'
import { buildRuntimeGraph, type MapLink } from '@/lib/runtimeMap'
import { useRuntimesStore } from '@/stores/runtimes'

const PEER_IDS = 'agentkeeper:runtime-peer-ids'

function savedPeerIds(): Record<RuntimeId, string> {
  try { return JSON.parse(localStorage.getItem(PEER_IDS) ?? '{}') } catch { return {} }
}

type Call = (kind: 'revoke' | 'forget', runtimeId: RuntimeId, linkId: string) => Promise<MachineLinkResponse>

/**
 * The receiver enforces access, so its record goes first. Without it, only the sender can ask for a revoke, and its
 * record stays until the receiver confirms. Returns whether access is known to be gone.
 */
export async function removeLink(link: Pick<MapLink, 'id' | 'inbound' | 'outbound'>, call: Call): Promise<boolean> {
  if (link.inbound) await call('forget', link.inbound, link.id)
  else if (link.outbound && (await call('revoke', link.outbound, link.id)).revocationUnconfirmed) return false
  if (link.outbound) await call('forget', link.outbound, link.id)
  return true
}

/** Every saved delegation link the app can see, read from each connected runtime. */
export function useRuntimeLinks() {
  const runtimes = useRuntimesStore()
  const client = useQueryClient()
  const ids = computed(() => runtimes.connected.map(runtime => runtime.id))
  const results = useQueries({
    queries: computed(() => ids.value.map(id => ({
      queryKey: queryKeys.machineLinks(id),
      queryFn: async () => (await window.agentkeeper.machineLinks.request({ kind: 'list', runtimeId: id })).state,
      refetchOnMount: 'always' as const,
    }))),
  })
  const states = computed<Record<RuntimeId, PeerState | undefined>>(() =>
    Object.fromEntries(ids.value.map((id, index) => [id, results.value[index]?.data])))
  const loading = computed(() => results.value.some(result => result.isPending))
  const errors = computed<Record<RuntimeId, string>>(() => Object.fromEntries(
    ids.value.flatMap((id, index) => results.value[index]?.error ? [[id, ipcErrorMessage(results.value[index]!.error)]] : [])))

  // Lets a disconnected runtime keep its own card when another runtime links to it.
  const peerIds = ref(savedPeerIds())
  watch(states, current => {
    const seen = Object.fromEntries(Object.entries(current).flatMap(([id, state]) => state ? [[id, state.identity.peerId]] : []))
    if (Object.entries(seen).every(([id, peerId]) => peerIds.value[id] === peerId)) return
    peerIds.value = { ...peerIds.value, ...seen }
    try { localStorage.setItem(PEER_IDS, JSON.stringify(peerIds.value)) } catch { /* Kept for this window only. */ }
  }, { immediate: true })

  const graph = computed(() => buildRuntimeGraph(runtimes.list, states.value, peerIds.value))

  const busy = ref(false)
  const error = ref('')
  const unconfirmed = ref(false)

  function apply(runtimeId: RuntimeId, { state }: MachineLinkResponse) {
    client.setQueryData(queryKeys.machineLinks(runtimeId), state)
  }
  const refresh = (...only: RuntimeId[]) =>
    Promise.all((only.length ? only : ids.value).map(id => client.invalidateQueries({ queryKey: queryKeys.machineLinks(id) })))

  async function call(kind: 'test' | 'revoke' | 'forget', runtimeId: RuntimeId, linkId: string) {
    const result = await window.agentkeeper.machineLinks.request({ kind, runtimeId, linkId })
    apply(runtimeId, result)
    return result
  }

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    if (busy.value) return false
    busy.value = true
    error.value = ''
    unconfirmed.value = false
    try {
      await action()
      return true
    } catch (cause) {
      error.value = ipcErrorMessage(cause)
      return false
    } finally {
      busy.value = false
    }
  }

  const test = (link: MapLink) => run(async () => { if (link.outbound) await call('test', link.outbound, link.id) })

  const remove = (link: MapLink) => run(async () => {
    try {
      unconfirmed.value = !(await removeLink(link, call))
    } catch (cause) {
      await refresh()
      throw cause
    }
  })

  const forget = (runtimeId: RuntimeId, linkId: string) => run(() => call('forget', runtimeId, linkId))

  const canUpdate = (link: MapLink) => link.access !== 'discovery' && !!link.outbound && !!link.inbound &&
    !!states.value[link.outbound]?.grantUpdates && !!states.value[link.inbound]?.grantUpdates

  const update = (link: MapLink, terms: Omit<LinkUpdate, 'linkId'>) => run(async () => {
    const source = link.outbound && states.value[link.outbound]
    const destination = link.inbound && states.value[link.inbound]
    if (!source || !destination) return
    try {
      await window.agentkeeper.machineLinks.request({
        kind: 'update', linkId: link.id, projectIds: [...terms.projectIds], policy: { ...terms.policy },
        source: { runtimeId: link.outbound!, peerId: source.identity.peerId },
        destination: { runtimeId: link.inbound!, peerId: destination.identity.peerId },
      })
    } finally {
      await refresh(link.outbound!, link.inbound!)
    }
  })

  // A runtime marks its links offline when it starts and corrects that on first contact. Ask once, so the map
  // does not show working links as broken.
  const checked = new Set<string>()
  watch(() => graph.value.links, links => {
    for (const link of links) {
      if (link.trouble !== 'offline' || !link.outbound || checked.has(link.id)) continue
      checked.add(link.id)
      void call('test', link.outbound, link.id).catch(() => {})
    }
  }, { immediate: true })

  return reactive({ graph, states, errors, loading, busy, error, unconfirmed, refresh, test, remove, forget, canUpdate, update })
}

export type RuntimeLinks = ReturnType<typeof useRuntimeLinks>
