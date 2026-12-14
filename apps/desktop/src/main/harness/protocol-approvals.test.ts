import { describe, expect, it, vi } from 'vitest'
import { acpApprovalRequest, openCodeApprovalRequest } from './protocol-approvals'
import { replyToOpenCodePermission } from './opencode'

describe('acpApprovalRequest', () => {
  const options = [
    { optionId: 'a1', name: 'Allow', kind: 'allow_once' },
    { optionId: 'a2', name: 'Always', kind: 'allow_always' },
    { optionId: 'r1', name: 'Reject', kind: 'reject_once' },
  ]

  it('maps an execute call to a command request with the agent option ids', () => {
    const request = acpApprovalRequest({ toolCall: { toolCallId: 't', title: 'Run', kind: 'execute', rawInput: { command: ['git', 'push'] } }, options }, '/repo')
    expect(request).toMatchObject({ id: 't', kind: 'command', command: 'git push', cwd: '/repo' })
    expect(request?.options.map(o => [o.id, o.decision, o.scope])).toEqual([['a1', 'allow', 'once'], ['a2', 'allow', 'session'], ['r1', 'deny', 'once']])
  })

  it('unwraps a code-span title when the agent sends no raw input', () => {
    const request = acpApprovalRequest({ toolCall: { toolCallId: 't', title: '`touch x.txt`', kind: 'execute' }, options }, '/repo')
    expect(request?.command).toBe('touch x.txt')
    const plain = acpApprovalRequest({ toolCall: { toolCallId: 't', title: 'echo `date`', kind: 'execute' }, options }, '/repo')
    expect(plain?.command).toBe('echo `date`')
  })

  it('renders diff content for edits relative to the cwd', () => {
    const request = acpApprovalRequest({
      toolCall: { toolCallId: 't', kind: 'edit', content: [{ type: 'diff', path: '/repo/src/a.ts', oldText: 'x', newText: 'y' }] },
      options,
    }, '/repo')
    expect(request).toMatchObject({ kind: 'file-edit', filePath: '/repo/src/a.ts', title: 'src/a.ts' })
    expect(request?.diff).toContain('-x\n+y')
  })

  it('classifies fetches as network and drops unknown option kinds', () => {
    const request = acpApprovalRequest({ toolCall: { toolCallId: 't', kind: 'fetch' }, options: [...options, { optionId: 'z', kind: 'weird' }] }, '/repo')
    expect(request?.kind).toBe('network')
    expect(request?.options).toHaveLength(3)
  })

  it('returns null when nothing can be allowed', () => {
    expect(acpApprovalRequest({ toolCall: {}, options: [{ optionId: 'r', kind: 'reject_once' }] }, '/repo')).toBeNull()
  })
})

describe('openCodeApprovalRequest', () => {
  it('maps a v2 bash ask to a command request', () => {
    const request = openCodeApprovalRequest({ id: 'p1', sessionID: 's', permission: 'bash', patterns: ['rm -rf build'], metadata: {} }, '/repo')
    expect(request).toMatchObject({ id: 'p1', kind: 'command', command: 'rm -rf build' })
    expect(request?.options.map(o => o.id)).toEqual(['once', 'always', 'reject'])
  })

  it('maps a v1 edit ask with its diff', () => {
    const request = openCodeApprovalRequest({ id: 'p2', type: 'edit', title: 'Edit', metadata: { filepath: '/repo/a.ts', diff: '-a\n+b' } }, '/repo')
    expect(request).toMatchObject({ kind: 'file-edit', title: 'a.ts', diff: '-a\n+b' })
  })

  it('ignores payloads without an id', () => {
    expect(openCodeApprovalRequest({ permission: 'bash' }, '/repo')).toBeNull()
  })
})

describe('replyToOpenCodePermission', () => {
  it('uses the current route and falls back to the legacy one', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({ ok: true, status: 200 })
    await replyToOpenCodePermission('http://h', '/repo', 's1', 'p1', 'reject', 'no', fetchImpl as unknown as typeof fetch)
    expect(fetchImpl.mock.calls[0]![0]).toBe('http://h/permission/p1/reply?directory=%2Frepo')
    expect(JSON.parse(fetchImpl.mock.calls[0]![1].body)).toEqual({ reply: 'reject', message: 'no' })
    expect(fetchImpl.mock.calls[1]![0]).toBe('http://h/session/s1/permissions/p1?directory=%2Frepo')
    expect(JSON.parse(fetchImpl.mock.calls[1]![1].body)).toEqual({ response: 'reject' })
  })
})
