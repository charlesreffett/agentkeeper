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
  const links = scope.run(() => reactive(useMachineLinks(connected)))!
  return { links, connected, request, stop: () => scope.stop() }
}

afterEach(() => vi.unstubAllGlobals())

describe('Linked Machines settings', () => {
  it('requires explicit approval and sends only the selected destination scope by default', async () => {
    const { links, request, stop } = setup()
    links.destinationId = 'two'
    await nextTick()
    expect(links.canLink).toBe(false)
    links.approved = true
    links.destination.projectIds.push('two-project')
    expect(links.canLink).toBe(false)
    links.approved = true
    await links.link()
    expect(request).toHaveBeenLastCalledWith({
      kind: 'link', reverse: false,
      source: { runtimeId: 'one', peerId: 'one', endpoint: 'https://one:4200', projectIds: [] },
      destination: { runtimeId: 'two', peerId: 'two', endpoint: 'https://two:4200', projectIds: ['two-project'] },
    })
    expect(links.notice).toBe('linked')
    stop()
  })

  it('requires a project and fresh approval for each execution direction', async () => {
    const { links, request, stop } = setup()
    links.destinationId = 'two'
    await nextTick()
    links.reverse = true
    links.approved = true
    links.destination.execution = true
    expect(links.approved).toBe(false)
    links.approved = true
    expect(links.canLink).toBe(false)
    links.destination.projectIds = ['two-project']
    links.source.execution = true
    links.reverse = false
    links.reverse = true
    expect(links.source.execution).toBe(false)
    expect(links.destination.execution).toBe(true)
    links.approved = true
    await links.link()
    const input = request.mock.calls.at(-1)![0]
    expect(input).toMatchObject({ reverse: true, destination: { execution: true } })
    expect(input.kind === 'link' && input.source.execution).toBeUndefined()
    expect(links.destination.execution).toBe(false)
    stop()
  })

  it('keeps reverse access separate and reports a failed reverse grant', async () => {
    const { links, request, stop } = setup()
    links.destinationId = 'two'
    await nextTick()
    links.reverse = true
    links.source.projectIds = ['one-project']
    links.approved = true
    links.source.endpoint = 'https://other:4200'
    expect(links.canLink).toBe(false)
    links.approved = true
    request.mockResolvedValueOnce({ state: peer('one'), reverseFailed: true })
    await links.link()
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
      reverse: true,
      source: expect.objectContaining({ endpoint: 'https://other:4200', projectIds: ['one-project'] }),
      destination: expect.objectContaining({ projectIds: [] }),
    }))
    expect(links.notice).toBe('reverseFailed')
    stop()
  })

  it('rejects aliases and drops stale responses and approvals on disconnect', async () => {
    const { links, request, connected, stop } = setup()
    let finish!: (value: MachineLinkResponse) => void
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    links.destinationId = 'two'
    request.mockResolvedValueOnce({ state: peer('one') })
    links.destinationId = 'three'
    await nextTick()
    finish({ state: peer('two') })
    await nextTick()
    links.approved = true
    expect(links.samePeer).toBe(true)
    expect(links.canLink).toBe(false)
    connected.value = ['one', 'two']
    await nextTick()
    expect(links.destinationId).toBe('')
    expect(links.approved).toBe(false)
    stop()
  })

  it('refreshes both identities and requires new approval after a pairing error', async () => {
    const { links, request, stop } = setup()
    links.destinationId = 'two'
    await nextTick()
    links.approved = true
    request.mockRejectedValueOnce(new Error('Changed identity'))
    await links.link()
    expect(links.error).toBe('Changed identity')
    request.mockClear()
    links.refresh()
    await nextTick()
    expect(request.mock.calls).toEqual([
      [{ kind: 'list', runtimeId: 'one' }],
      [{ kind: 'list', runtimeId: 'two' }],
    ])
    expect(links.error).toBe('')
    expect(links.canLink).toBe(false)
    stop()
  })

  it('routes actions to the selected source and distinguishes failed tests and unconfirmed revocation', async () => {
    const { links, request, stop } = setup()
    links.sourceId = 'two'
    await nextTick()
    request.mockRejectedValueOnce(new Error('Unreachable'))
    await links.act('test', 'out')
    expect(links.error).toBe('Unreachable')
    request.mockResolvedValueOnce({ state: peer('two'), revocationUnconfirmed: true })
    await links.act('revoke', 'out')
    expect(links.notice).toBe('unconfirmed')
    await links.act('forget', 'out')
    for (const kind of ['test', 'revoke', 'forget']) {
      expect(request).toHaveBeenCalledWith({ kind, runtimeId: 'two', linkId: 'out' })
    }
    stop()
  })
})
