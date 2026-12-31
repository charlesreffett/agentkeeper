import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive, ref } from 'vue'
import type { MachineLinkRequest, MachineLinkResponse, PeerState } from '@shared/machine-links'
import { useMachineLinks } from './useMachineLinks'

function peer(id: string): PeerState {
  return {
    identity: { peerId: id, owner: 'owner', host: id, profile: 'work' },
    endpoint: `https://${id}:4200`, listening: false, executionEnabled: true, links: [],
    projects: [{ id: id + '-project', name: 'Example' }],
  }
}

function setup() {
  const scope = effectScope()
  const request = vi.fn(async (input: MachineLinkRequest): Promise<MachineLinkResponse> => ({
    state: peer(input.kind === 'link' ? input.source.runtimeId : input.runtimeId),
  }))
  vi.stubGlobal('window', { agentkeeper: { machineLinks: { request } } })
  const connected = ref(['one', 'two', 'three'])
  const selected = ref('one')
  const links = scope.run(() => reactive(useMachineLinks(connected, selected)))!
  return { links, selected, connected, request, stop: () => scope.stop() }
}

afterEach(() => vi.unstubAllGlobals())

describe('Delegation settings', () => {
  it('defaults to read-only and prevents an onward hop under a limited grant', async () => {
    const { links, request, stop } = setup()
    links.destinationId = 'two'
    await nextTick()
    Object.assign(links.destination.state!, { workerPolicy: true, workerAccess: true })
    links.destination.delegate = true
    await links.link()
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      destination: expect.objectContaining({ policy: { access: 'read', shared: false, delegate: false } }),
    }))
    stop()
  })

  it('only grants execution on explicit submission, scoped to current destination projects', async () => {
    const { links, request, stop } = setup()
    links.destinationId = 'two'
    await nextTick()
    expect(links.canLink).toBe(true)
    expect(request.mock.calls.map(([input]) => input.kind)).toEqual(['list', 'list'])
    await links.link()
    expect(request).toHaveBeenLastCalledWith({
      kind: 'link', reverse: false,
      source: { runtimeId: 'one', peerId: 'one', endpoint: 'https://one:4200', projectIds: [] },
      destination: { runtimeId: 'two', peerId: 'two', endpoint: 'https://two:4200', projectIds: ['two-project'], execution: true },
    })
    expect(links.notice).toBe('linked')
    stop()
  })

  it('requires a valid project scope for each direction and never falls back to discovery', async () => {
    const { links, request, stop } = setup()
    links.destinationId = 'two'
    await nextTick()
    links.destination.state!.projects.push({ id: 'other', name: 'Other' })
    links.destination.allProjects = false
    links.destination.projectIds = ['stale']
    expect(links.canLink).toBe(false)
    links.destination.projectIds = ['other']
    links.reverse = true
    links.source.allProjects = false
    expect(links.canLink).toBe(false)
    links.source.projectIds = ['one-project']
    await links.link()
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
      reverse: true,
      source: expect.objectContaining({ execution: true, projectIds: ['one-project'] }),
      destination: expect.objectContaining({ execution: true, projectIds: ['other'] }),
    }))
    stop()
  })

  it('blocks disabled or unsupported runtimes and invalid project counts', async () => {
    const { links, request, stop } = setup()
    links.destinationId = 'two'
    await nextTick()
    request.mockClear()
    links.source.state!.executionEnabled = false
    await links.link()
    links.source.state!.executionEnabled = true
    delete links.destination.state!.executionEnabled
    await links.link()
    links.destination.state!.executionEnabled = true
    links.destination.state!.projects = []
    await links.link()
    links.destination.state!.projects = Array.from({ length: 129 }, (_, id) => ({ id: String(id), name: String(id) }))
    await links.link()
    expect(request).not.toHaveBeenCalled()
    stop()
  })

  it('keeps reverse access separate and reports a failed reverse grant', async () => {
    const { links, request, stop } = setup()
    links.destinationId = 'two'
    await nextTick()
    links.reverse = true
    links.source.projectIds = ['one-project']
    links.source.endpoint = 'https://other:4200'
    expect(links.canLink).toBe(true)
    request.mockResolvedValueOnce({ state: peer('one'), reverseFailed: true })
    await links.link()
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
      reverse: true,
      source: expect.objectContaining({ endpoint: 'https://other:4200', projectIds: ['one-project'] }),
      destination: expect.objectContaining({ projectIds: ['two-project'], execution: true }),
    }))
    expect(links.notice).toBe('reverseFailed')
    stop()
  })

  it('rejects aliases and drops stale responses on disconnect', async () => {
    const { links, request, connected, stop } = setup()
    let finish!: (value: MachineLinkResponse) => void
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    links.destinationId = 'two'
    request.mockResolvedValueOnce({ state: peer('one') })
    links.destinationId = 'three'
    await nextTick()
    finish({ state: peer('two') })
    await nextTick()
    expect(links.samePeer).toBe(true)
    expect(links.canLink).toBe(false)
    connected.value = ['one', 'two']
    await nextTick()
    expect(links.destinationId).toBe('')
    stop()
  })

  it('preserves a narrowed selection when refreshing both identities after a pairing error', async () => {
    const { links, request, stop } = setup()
    links.destinationId = 'two'
    await nextTick()
    links.destination.allProjects = false
    links.destination.projectIds = ['two-project']
    request.mockRejectedValueOnce(new Error('Changed identity'))
    await links.link()
    expect(links.error).toBe('Changed identity')
    request.mockClear()
    links.refresh()
    expect(links.canLink).toBe(false)
    await nextTick()
    expect(request.mock.calls).toEqual([
      [{ kind: 'list', runtimeId: 'one' }],
      [{ kind: 'list', runtimeId: 'two' }],
    ])
    expect(links.error).toBe('')
    expect(links.destination.allProjects).toBe(false)
    expect(links.destination.projectIds).toEqual(['two-project'])
    expect(links.canLink).toBe(true)
    stop()
  })

  it('never substitutes a different connected machine for the selected source', async () => {
    const { selected, connected, links, request, stop } = setup()
    links.destinationId = 'two'
    await nextTick()
    request.mockClear()
    connected.value = ['two', 'three']
    await nextTick()
    expect(links.sourceId).toBe('')
    expect(links.destinationId).toBe('')
    await links.act('remove', 'out')
    expect(request).not.toHaveBeenCalled()
    selected.value = 'three'
    await nextTick()
    expect(request).toHaveBeenCalledWith({ kind: 'list', runtimeId: 'three' })
    stop()
  })

  it('routes actions to the selected source and distinguishes failed tests and unconfirmed revocation', async () => {
    const { links, selected, request, stop } = setup()
    selected.value = 'two'
    await nextTick()
    request.mockRejectedValueOnce(new Error('Unreachable'))
    await links.act('test', 'out')
    expect(links.error).toBe('Unreachable')
    request.mockResolvedValueOnce({ state: peer('two'), revocationUnconfirmed: true })
    await links.act('remove', 'out')
    expect(links.notice).toBe('unconfirmed')
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'forget' }))
    for (const kind of ['test', 'revoke']) {
      expect(request).toHaveBeenCalledWith({ kind, runtimeId: 'two', linkId: 'out' })
    }
    stop()
  })
})

it('requires explicit revocation on the destination after a local forget, before a new submission', async () => {
  const { links, request, stop } = setup()
  const destination = peer('two')
  const grant = {
    id: 'remaining', peer: peer('one').identity, direction: 'inbound', status: 'online',
    projects: [], lastContactAt: null,
  } as const
  destination.links.push(
    { ...grant, projects: [], id: 'reverse', direction: 'outbound' },
    { ...grant, projects: [], id: 'unrelated', peer: peer('three').identity },
    { ...grant, projects: [], id: 'old', status: 'revoked' },
    { ...grant, projects: [] },
  )
  request.mockResolvedValueOnce({ state: destination })
  links.destinationId = 'two'
  await nextTick()
  expect(links.remainingGrant?.id).toBe('remaining')
  request.mockClear()
  await links.link()
  expect(request).not.toHaveBeenCalled()
  request.mockResolvedValueOnce({ state: { ...destination, links: [{ ...grant, projects: [], status: 'revoked' }] } })
  await links.removeRemainingGrant()
  expect(request.mock.calls.map(([input]) => input.kind)).toEqual(['revoke', 'forget'])
  expect(request).toHaveBeenLastCalledWith({ kind: 'forget', runtimeId: 'two', linkId: 'remaining' })
  expect(request).toHaveBeenCalledWith({ kind: 'revoke', runtimeId: 'two', linkId: 'remaining' })
  expect(links.source.state?.identity.peerId).toBe('one')
  expect(links.remainingGrant).toBeUndefined()
  expect(links.canLink).toBe(true)
  stop()
})

it.each(['confirmed', 'unconfirmed', 'failed', 'cleanup failed'])('removes a source grant only after confirmation (%s)', async outcome => {
  const { links, request, stop } = setup()
  await nextTick()
  const state = peer('one')
  state.links.push({
    id: 'out', direction: 'outbound', status: 'revoked', peer: peer('two').identity,
    projects: [], lastContactAt: null,
  })
  request.mockClear()
  if (outcome === 'failed') request.mockRejectedValueOnce(new Error('Offline'))
  else request.mockResolvedValueOnce({ state, revocationUnconfirmed: outcome === 'unconfirmed' })
  if (outcome === 'cleanup failed') request.mockRejectedValueOnce(new Error('Cleanup failed'))
  await links.act('remove', 'out')
  const confirmed = outcome === 'confirmed' || outcome === 'cleanup failed'
  expect(request.mock.calls.map(([input]) => input.kind)).toEqual(confirmed ? ['revoke', 'forget'] : ['revoke'])
  if (confirmed) expect(request).toHaveBeenLastCalledWith({ kind: 'forget', runtimeId: 'one', linkId: 'out' })
  if (outcome === 'unconfirmed' || outcome === 'cleanup failed') expect(links.source.state?.links).toEqual(state.links)
  if (outcome === 'confirmed') expect(links.source.state?.links).toEqual([])
  stop()
})
