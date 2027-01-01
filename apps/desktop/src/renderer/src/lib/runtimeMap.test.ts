import { describe, expect, it } from 'vitest'
import type { RuntimeInfo } from '@shared/ipc-contract'
import type { PeerLink, PeerState, WorkerPolicy } from '@shared/machine-links'
import { buildRuntimeGraph, LABEL_WIDTH, layoutRuntimeMap, NODE_WIDTH, reachOf } from './runtimeMap'

const runtime = (id: string): RuntimeInfo => ({ id, kind: id === 'local' ? 'local' : 'ssh', label: id, state: 'connected' })
const identity = (id: string) => ({ peerId: `p-${id}`, owner: 'me', host: id, profile: 'default' })

type Grant = [from: string, to: string, access?: WorkerPolicy['access'], delegate?: boolean]
function states(ids: string[], grants: Grant[]): Record<string, PeerState> {
  return Object.fromEntries(ids.map(id => [id, {
    identity: identity(id), projects: [], endpoint: '', listening: false,
    links: grants.flatMap(([from, to, access = 'read', delegate = false]): PeerLink[] => {
      const shared = { id: `${from}>${to}`, status: 'online' as const, projects: [], execution: true, lastContactAt: 1, policy: { access, delegate, shared: false } }
      return from === id ? [{ ...shared, direction: 'outbound', peer: identity(to) }]
        : to === id ? [{ ...shared, direction: 'inbound', peer: identity(from) }] : []
    }),
  }]))
}
const graphOf = (ids: string[], grants: Grant[]) => buildRuntimeGraph(ids.map(runtime), states(ids, grants))

describe('buildRuntimeGraph', () => {
  it('shows this computer once and joins both records of a link', () => {
    const graph = graphOf(['local', 'vm'], [['local', 'vm', 'full', true]])
    expect(graph.nodes.map(node => node.id)).toEqual(['local', 'vm'])
    expect(graph.links).toMatchObject([{ from: 'local', to: 'vm', access: 'full', delegate: true, trouble: null, outbound: 'local', inbound: 'vm' }])
  })

  it('draws one line for two directions only when access matches', () => {
    expect(graphOf(['a', 'b'], [['a', 'b'], ['b', 'a']]).edges.map(edge => edge.links.length)).toEqual([2])
    expect(graphOf(['a', 'b'], [['a', 'b'], ['b', 'a', 'edit']]).edges.map(edge => edge.links.length)).toEqual([1, 1])
  })

  it('adds a runtime known only through a link, and never a second card for a disconnected one', () => {
    const all = states(['a', 'b'], [['a', 'b'], ['a', 'x']])
    const only = { a: all.a, b: undefined }
    expect(buildRuntimeGraph([runtime('a'), runtime('b')], only, { b: 'p-b' }).nodes)
      .toMatchObject([{ id: 'a', known: true }, { id: 'b', known: false }, { id: 'peer:p-x', label: 'x', known: false }])
  })

  it('flags a link that only one loaded side has, and keeps revoked entries off the map', () => {
    const all = states(['a', 'b'], [['a', 'b']])
    all.b!.links = []
    expect(buildRuntimeGraph([runtime('a'), runtime('b')], all).links[0]?.trouble).toBe('stale')
    all.a!.links[0]!.status = 'revoked'
    const graph = buildRuntimeGraph([runtime('a'), runtime('b')], all)
    expect(graph.links).toEqual([])
    expect(graph.leftovers).toMatchObject([{ runtimeId: 'a', link: { id: 'a>b' } }])
  })

  it('does not blame the sender for a receiver that has not heard from it yet', () => {
    const all = states(['b'], [['x', 'b']])
    all.b!.links[0]!.status = 'offline'
    expect(buildRuntimeGraph([runtime('b')], all).links[0]?.trouble).toBeNull()
  })
})

describe('reachOf', () => {
  const ids = ['a', 'b', 'c', 'd']
  const names = (reach: ReturnType<typeof reachOf>) => reach.hops.map(hop => [hop.link.to, hop.via])

  it('continues one hop when passing work on is allowed, then reports the limit', () => {
    const reach = reachOf(graphOf(ids, [['a', 'b', 'full', true], ['b', 'c', 'full', true], ['c', 'd']]), 'a')
    expect(names(reach)).toEqual([['b', undefined], ['c', 'b']])
    expect(reach.stops).toMatchObject([{ next: 'd', reason: 'limit' }])
  })

  it('stops where passing work on is off, unless another route gets there', () => {
    const grants: Grant[] = [['a', 'b', 'edit'], ['b', 'c']]
    expect(reachOf(graphOf(ids, grants), 'a').stops).toMatchObject([{ link: { to: 'b' }, next: 'c', reason: 'off' }])
    expect(reachOf(graphOf(ids, [...grants, ['a', 'c']]), 'a').stops).toEqual([])
  })

  it('never leads back to the start', () => {
    expect(names(reachOf(graphOf(ids, [['a', 'b', 'full', true], ['b', 'a', 'read']]), 'a'))).toEqual([['b', undefined]])
  })
})

interface Box { x1: number; y1: number; x2: number; y2: number }
const overlaps = (a: Box, b: Box) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2

function straightRuns(path: string) {
  const runs: { axis: string; at: number; from: number; to: number }[] = []
  let x = 0
  let y = 0
  for (const [, command, args] of path.matchAll(/([MHVQ])([^MHVQ]*)/g)) {
    const n = args!.trim().split(/\s+/).map(Number)
    if (command === 'M') [x, y] = n as [number, number]
    else if (command === 'Q') [x, y] = n.slice(2) as [number, number]
    else if (command === 'H') { runs.push({ axis: 'H', at: y, from: Math.min(x, n[0]!), to: Math.max(x, n[0]!) }); x = n[0]! }
    else { runs.push({ axis: 'V', at: x, from: Math.min(y, n[0]!), to: Math.max(y, n[0]!) }); y = n[0]! }
  }
  return runs
}

describe('layoutRuntimeMap', () => {
  it('steps a chain right and keeps siblings in one column', () => {
    const edges = [['local', 'vm'], ['vm', 'gpu'], ['local', 'mini']].map(([from, to]) => ({ id: `${from}>${to}`, from: from!, to: to!, links: [1] }))
    const { order, nodes } = layoutRuntimeMap(['mini', 'gpu', 'vm', 'local'], edges)
    expect(order).toEqual(['local', 'vm', 'gpu', 'mini'])
    expect(nodes.vm!.x).toBe(nodes.mini!.x)
    expect(nodes.gpu!.x).toBeGreaterThan(nodes.vm!.x)
  })

  it('never covers a card, a label, or an unrelated line, whatever is linked', () => {
    let seed = 7
    const random = (max: number) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * max)
    const problems: string[] = []
    for (let round = 0; round < 400; round++) {
      const ids = Array.from({ length: 2 + random(7) }, (_, index) => index ? `n${index}` : 'local')
      const edges = new Map<string, { id: string; from: string; to: string; links: number[] }>()
      for (let i = 0; i < 1 + random(ids.length * 2); i++) {
        const from = ids[random(ids.length)]!
        const to = ids[random(ids.length)]!
        const back = edges.get(`${to}>${from}`)
        if (from === to || back?.links.length === 2) continue
        edges.set(`${from}>${to}`, { id: `${from}>${to}`, from, to, links: !back && !random(8) ? [1, 2] : [1] })
      }
      for (const [key, edge] of edges) if (edge.links.length === 2) edges.delete(key.split('>').reverse().join('>'))
      if (!edges.size) continue
      const map = layoutRuntimeMap(ids, [...edges.values()])
      const labels = map.edges.map(({ label }) => ({ x1: label.x - LABEL_WIDTH / 2, x2: label.x + LABEL_WIDTH / 2, y1: label.y - 11.5, y2: label.y + 11.5 }))
      const cards = Object.values(map.nodes).map(node => ({ x1: node.x, x2: node.x + NODE_WIDTH, y1: node.y, y2: node.y + node.height }))
      const found = new Set<string>()
      labels.forEach((label, index) => {
        if (cards.some(card => overlaps(label, card))) found.add('label on card')
        if (labels.slice(index + 1).some(other => overlaps(label, other))) found.add('label on label')
        if (label.x2 > map.width || label.y2 > map.height) found.add('label outside')
      })
      const runs = map.edges.flatMap(shape => {
        const { from, to } = edges.get(shape.id)!
        const trunk = map.order.indexOf(to) > map.order.indexOf(from) ? `from ${from}` : `to ${to}`
        return [...straightRuns(shape.trunk).map(run => ({ ...run, owner: trunk })), ...straightRuns(shape.branch).map(run => ({ ...run, owner: shape.id }))]
      })
      runs.forEach((a, index) => runs.slice(index + 1).forEach(b => {
        if (a.axis === b.axis && a.owner !== b.owner && Math.abs(a.at - b.at) < 4 && Math.min(a.to, b.to) - Math.max(a.from, b.from) > 2) found.add('line on line')
      }))
      if (found.size) problems.push(`${[...found].join(', ')}: ${[...edges.keys()].join(' ')}`)
    }
    expect(problems).toEqual([])
  })
})
