import type { RuntimeInfo } from '@shared/ipc-contract'
import type { PeerLink, PeerState } from '@shared/machine-links'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '@shared/runtime-identity'

export type LinkAccess = 'read' | 'edit' | 'full' | 'discovery'
export type LinkTrouble = 'offline' | 'incompatible' | 'pending' | 'stale'

export interface MapNode {
  id: string
  label: string
  /** Missing for a runtime this app only knows through somebody else's link. */
  runtime?: RuntimeInfo
  /** False while its own links cannot be read: no links seen does not mean it has none. */
  known: boolean
}

/** One direction of access. Each end may hold a record, and the app may see only one of them. */
export interface MapLink {
  id: string
  from: string
  to: string
  access: LinkAccess
  delegate: boolean
  trouble: LinkTrouble | null
  record: PeerLink
  outbound?: RuntimeId
  inbound?: RuntimeId
}

/** A line. Two directions with the same access share one. */
export interface MapEdge {
  id: string
  from: string
  to: string
  access: LinkAccess
  trouble: LinkTrouble | null
  links: MapLink[]
}

export interface RuntimeGraph {
  nodes: MapNode[]
  links: MapLink[]
  edges: MapEdge[]
  /** Entries left behind by a removal the other runtime has not confirmed or cleaned up. */
  leftovers: { runtimeId: RuntimeId; link: PeerLink }[]
}

const accessOf = (link: PeerLink): LinkAccess => link.execution ? link.policy?.access ?? 'full' : 'discovery'

export function buildRuntimeGraph(
  runtimes: RuntimeInfo[],
  states: Record<RuntimeId, PeerState | undefined>,
  lastPeerIds: Record<RuntimeId, string> = {},
): RuntimeGraph {
  const nodes: MapNode[] = runtimes.map(runtime => ({ id: runtime.id, label: runtime.label, runtime, known: !!states[runtime.id] }))
  const byPeer = new Map<string, string>()
  for (const { id } of runtimes) {
    const peerId = states[id]?.identity.peerId ?? lastPeerIds[id]
    if (peerId && !byPeer.has(peerId)) byPeer.set(peerId, id)
  }
  const nodeOf = (peer: PeerLink['peer']) => {
    const existing = byPeer.get(peer.peerId)
    if (existing) return existing
    const id = `peer:${peer.peerId}`
    byPeer.set(peer.peerId, id)
    nodes.push({ id, label: peer.host, known: false })
    return id
  }

  const ends = new Map<string, { out?: [RuntimeId, PeerLink]; in?: [RuntimeId, PeerLink] }>()
  const leftovers: RuntimeGraph['leftovers'] = []
  for (const { id } of runtimes) {
    for (const link of states[id]?.links ?? []) {
      if (link.status === 'revoked') { leftovers.push({ runtimeId: id, link }); continue }
      const entry = ends.get(link.id) ?? {}
      entry[link.direction === 'outbound' ? 'out' : 'in'] = [id, link]
      ends.set(link.id, entry)
    }
  }

  const links: MapLink[] = []
  for (const [id, { out, in: into }] of ends) {
    const record = (out ?? into)![1]
    const from = out ? out[0] : nodeOf(record.peer)
    const to = into ? into[0] : nodeOf(record.peer)
    if (from === to) continue
    const oneSided = out ? !into && !!states[to] : !!states[from]
    // A receiver only learns that its sender is gone when work stops arriving, so its own "offline" is no fault.
    const status = out ? record.status : record.status === 'offline' ? 'online' : record.status
    links.push({
      id, from, to, record, access: accessOf(record), delegate: !!record.policy?.delegate,
      trouble: oneSided ? 'stale' : status === 'online' || status === 'revoked' ? null : status,
      outbound: out?.[0], inbound: into?.[0],
    })
  }

  const edges: MapEdge[] = []
  for (const link of links) {
    const back = edges.find(edge => edge.links.length === 1 && edge.from === link.to && edge.to === link.from &&
      edge.access === link.access && edge.trouble === link.trouble)
    if (back) back.links.push(link)
    else edges.push({ id: link.id, from: link.from, to: link.to, access: link.access, trouble: link.trouble, links: [link] })
  }
  return { nodes, links, edges, leftovers }
}

export interface Reach {
  hops: { link: MapLink; via?: string }[]
  /** Where work stops although another link continues. */
  stops: { link: MapLink; next: string; reason: 'off' | 'limit' }[]
}

/** Everything work from one runtime can reach: a direct link, then at most one more hop. */
export function reachOf(graph: RuntimeGraph, start: string): Reach {
  const from = (id: string) => graph.links.filter(link => link.from === id && link.access !== 'discovery')
  const hops: Reach['hops'] = []
  const stops: Reach['stops'] = []
  for (const first of from(start)) {
    hops.push({ link: first })
    if (first.trouble) continue
    for (const second of from(first.to)) {
      if (second.to === start) continue
      if (!first.delegate) { stops.push({ link: first, next: second.to, reason: 'off' }); continue }
      if (second.trouble) continue
      hops.push({ link: second, via: first.to })
      for (const third of from(second.to)) {
        if (third.to !== start && third.to !== first.to) stops.push({ link: second, next: third.to, reason: 'limit' })
      }
    }
  }
  return { hops, stops: stops.filter(stop => !hops.some(hop => hop.link.to === stop.next)) }
}

export const NODE_WIDTH = 168
export const NODE_HEIGHT = 52
export const LABEL_WIDTH = 124
const GAP = 18
const STEP = 176
const MARGIN = 32
/** Distance between lines that meet at one card. A label is 23px tall. */
const PORT = 26
/** Room right of the cards for the labels of links that go back up. */
const LANE = 150
const TRACK = 14

export interface EdgeShape {
  id: string
  /** Shared by every line of one sender, or of one receiver for lines that go up. */
  trunk: string
  branch: string
  heads: string[]
  label: { x: number; y: number }
}

export interface MapLayout {
  width: number
  height: number
  order: string[]
  nodes: Record<string, { x: number; y: number; height: number }>
  edges: EdgeShape[]
}

type EdgeEnds = Pick<MapEdge, 'id' | 'from' | 'to'> & { links: unknown[] }

const arrow = (x: number, y: number, to: 'left' | 'right') => {
  const back = to === 'left' ? 1 : -1
  return `M${x + 11 * back} ${y - 6}L${x + back} ${y}L${x + 11 * back} ${y + 6}Z`
}

function arrange(ids: string[], edges: EdgeEnds[]) {
  const open = new Set<string>()
  const done = new Set<string>()
  const post: string[] = []
  const visit = (id: string) => {
    open.add(id)
    for (const edge of edges.filter(edge => edge.from === id).reverse()) {
      if (!open.has(edge.to) && !done.has(edge.to)) visit(edge.to)
    }
    open.delete(id)
    done.add(id)
    post.push(id)
  }
  const receives = (id: string) => Number(edges.some(edge => edge.to === id))
  const roots = [...ids].sort((a, b) => Number(b === LOCAL_RUNTIME_ID) - Number(a === LOCAL_RUNTIME_ID) || receives(a) - receives(b))
  const order: string[] = []
  for (const id of roots) {
    if (done.has(id)) continue
    const start = post.length
    visit(id)
    order.push(...post.slice(start).reverse())
  }
  const row = new Map(order.map((id, index) => [id, index]))
  const isUp = (edge: EdgeEnds) => row.get(edge.to)! < row.get(edge.from)!
  const depth = new Map(order.map(id => [id, 0]))
  for (const id of order) {
    for (const edge of edges) {
      if (edge.from === id && !isUp(edge)) depth.set(edge.to, Math.max(depth.get(edge.to)!, depth.get(id)! + 1))
    }
  }
  return { order, row, depth, up: edges.filter(isUp), down: edges.filter(edge => !isUp(edge)) }
}

/**
 * Each runtime has its own row, one step right of the runtimes that send work to it. Links that go down leave
 * through the sender's trunk on the left. Links that go up enter the receiver through its own trunk on the right.
 * Labels sit in the row of the card they belong to, so no label or line can cover another.
 */
export function layoutRuntimeMap(ids: string[], edges: EdgeEnds[]): MapLayout {
  const { order, row, depth, up, down } = arrange(ids, edges)
  const nodes: MapLayout['nodes'] = {}
  if (!edges.length) {
    order.forEach((id, index) => { nodes[id] = { x: MARGIN + index * (NODE_WIDTH + 40), y: 24, height: NODE_HEIGHT } })
    return { width: MARGIN + order.length * (NODE_WIDTH + 40), height: 24 + NODE_HEIGHT + 24, order, nodes, edges: [] }
  }

  const left = new Map(order.map(id => [id, down.filter(edge => edge.to === id)
    .sort((a, b) => row.get(b.from)! - row.get(a.from)!).map(edge => edge.id)]))
  const right = new Map(order.map(id => [id, [
    ...(up.some(edge => edge.to === id) ? ['in'] : []),
    ...up.filter(edge => edge.from === id).sort((a, b) => row.get(a.to)! - row.get(b.to)!).map(edge => edge.id),
  ]]))
  let y = 24
  for (const id of order) {
    const height = Math.max(NODE_HEIGHT, Math.max(left.get(id)!.length, right.get(id)!.length) * PORT)
    nodes[id] = { x: MARGIN + depth.get(id)! * STEP, y, height }
    y += height + GAP
  }
  const port = (id: string, side: typeof left, key: string) => {
    const keys = side.get(id)!
    return nodes[id]!.y + nodes[id]!.height / 2 + (keys.indexOf(key) - (keys.length - 1) / 2) * PORT
  }
  // A trunk that would run through another card in its own column leaves from the card's side instead.
  const blocked = order.filter(id => order.some(other => nodes[other]!.x === nodes[id]!.x && row.get(other)! > row.get(id)! &&
    down.some(edge => edge.from === id && row.get(edge.to)! > row.get(other)!)))
  const edgeRight = Math.max(...order.map(id => nodes[id]!.x)) + NODE_WIDTH
  const receivers = [...new Set(up.map(edge => edge.to))].sort((a, b) => row.get(b)! - row.get(a)!)

  const shapes = edges.map((edge): EdgeShape => {
    const a = nodes[edge.from]!
    const b = nodes[edge.to]!
    const both = edge.links.length > 1
    if (down.includes(edge)) {
      const side = blocked.indexOf(edge.from)
      const x = side < 0 ? a.x + 24 : a.x - 9 - 6 * (side % 3)
      const end = port(edge.to, left, edge.id)
      const start = side < 0 ? `M${x} ${a.y + a.height + 12}` : `M${a.x} ${a.y + a.height / 2 + 8}H${x}`
      return {
        id: edge.id,
        trunk: `${start}V${end - 8}Q${x} ${end} ${x + 8} ${end}`, // i18n-ignore: SVG path
        branch: `M${x + (both ? 12 : 8)} ${end}H${b.x - 10}`,
        heads: [arrow(b.x, end, 'right'), ...(both ? [arrow(x + 1, end, 'left')] : [])],
        label: { x: a.x + 24 + (STEP - 24) / 2 - (both ? 0 : 4), y: end },
      }
    }
    const start = port(edge.from, right, edge.id)
    const end = port(edge.to, right, 'in')
    const x = edgeRight + LANE - 8 + TRACK * receivers.indexOf(edge.to)
    return {
      id: edge.id,
      trunk: `M${x - 8} ${start}Q${x} ${start} ${x} ${start - 8}V${end + 8}Q${x} ${end} ${x - 8} ${end}H${b.x + NODE_WIDTH + 11}`, // i18n-ignore: SVG path
      branch: `M${a.x + NODE_WIDTH + (both ? 11 : 2)} ${start}H${x - 8}`,
      heads: [arrow(b.x + NODE_WIDTH, end, 'left'), ...(both ? [arrow(a.x + NODE_WIDTH, start, 'left')] : [])],
      label: { x: edgeRight + LANE / 2 - 2, y: start },
    }
  })
  return {
    width: edgeRight + (receivers.length ? LANE + TRACK * receivers.length + 4 : 24),
    height: y + 6, order, nodes, edges: shapes,
  }
}
