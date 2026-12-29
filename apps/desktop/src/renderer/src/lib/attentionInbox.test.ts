import { describe, expect, it } from 'vitest'
import type { Approval, UsageLimitHold } from '@shared/ipc-contract'
import type { UnifiedSession } from '@/composables/useUnifiedSessions'
import { attentionCount, attentionItems } from './attentionInbox'

function session(localId: string, status: UnifiedSession['status'], extra: Partial<UnifiedSession> = {}) {
  return {
    localId, status, source: 'live', title: localId, lastActivityAt: 100,
    lastUserMessageAt: 50, projectName: 'Project', ...extra,
  } as UnifiedSession
}

const approval = { sessionLocalId: 'worker', status: 'pending', createdAt: 200, agentLabel: 'Reviewer' } as Approval
const hold = { sessionId: 'worker' } as UsageLimitHold

describe('attention inbox', () => {
  it('keeps approvals together and reveals remaining blockers after a decision', () => {
    const sessions = [session('worker', 'error')]
    const items = attentionItems(sessions, [approval, { ...approval, id: 'other' }], [hold], new Map())
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ reason: 'approval', updatedAt: 200, detail: 'Reviewer' })
    expect(items[0]?.approvals).toHaveLength(2)
    expect(attentionItems(sessions, [{ ...approval, status: 'allowed' }], [hold], new Map())[0]?.reason).toBe('limit')
    expect(attentionItems(sessions, [], [], new Map())[0]?.reason).toBe('error')
  })

  it('shows the lead and blocked roles for active workers across projects', () => {
    const items = attentionItems([
      session('lead', 'running'),
      session('worker', 'running', { parentSessionId: 'lead', attentionRoles: ['Designer'] }),
      session('other', 'blocked', { projectName: 'Other', source: 'persisted', lastActivityAt: 300 }),
    ], [], [], new Map())
    expect(items.map(i => i.project)).toEqual(['Other', 'Project'])
    expect(items[1]).toMatchObject({ detail: 'lead · Designer', reason: 'blocked' })
  })

  it('lists a running session that waits for an answer', () => {
    const items = attentionItems([session('asks', 'running', { awaitsAnswer: true }), session('busy', 'running')], [], [], new Map())
    expect(items).toMatchObject([{ sessionId: 'asks', section: 'attention', reason: 'blocked' }])
  })

  it('orders by urgency then recency and ignores history and sessions without a finished turn', () => {
    const items = attentionItems([
      session('done', 'completed'), session('answer', 'idle'), session('issue', 'error'),
      session('busy', 'running'), session('new', 'idle', { lastUserMessageAt: null }),
      session('paused', 'suspended'), session('old', 'inactive', { source: 'historical' }),
    ], [], [], new Map())
    expect(items.map(i => i.section)).toEqual(['attention', 'review', 'completed'])
  })

  it('recognizes a first turn and ignores later metadata updates after dismissal', () => {
    const first = session('new', 'idle', { currentTurnEndedAt: 90, lastUserMessageAt: null })
    expect(attentionItems([first], [], [], new Map())[0]?.reason).toBe('review')
    expect(attentionItems([first], [], [], new Map([['review:new', 90]]))).toEqual([])
  })

  it('keeps PR feedback actionable without masking session blockers', () => {
    const linked = new Map([['a', '#12 · Broken build']])
    const lookup = (status: UnifiedSession['status']) => attentionItems([session('a', status)], [], [], new Map(), linked)
    expect(lookup('completed')[0]).toMatchObject({ reason: 'pullRequest', section: 'attention', detail: '#12 · Broken build' })
    expect(lookup('blocked')[0]?.reason).toBe('blocked')
  })

  it('tells apart sessions with one raw id on two machines, and marks the one that is away', () => {
    const items = attentionItems(
      [session('local~a', 'running'), session('rt-aaaaaaaa~a', 'running', { offline: true })],
      [{ ...approval, id: 'local~1', sessionLocalId: 'local~a' }, { ...approval, id: 'rt-aaaaaaaa~1', sessionLocalId: 'rt-aaaaaaaa~a' }],
      [], new Map(),
    )
    expect(items.map(({ sessionId, offline, approvals }) => [sessionId, offline, approvals.map(({ id }) => id)])).toEqual([
      ['local~a', false, ['local~1']], ['rt-aaaaaaaa~a', true, ['rt-aaaaaaaa~1']],
    ])
  })

  it('counts what needs the user: attention items and waiting workflow steps', () => {
    const items = attentionItems([session('a', 'error'), session('b', 'blocked'), session('c', 'idle'), session('d', 'completed')], [], [], new Map())
    expect(items).toHaveLength(4)
    expect(attentionCount(items, [{}])).toBe(3)
    expect(attentionCount([], [])).toBe(0)
  })

  it('dismisses only the current update and never suppresses attention', () => {
    const dismissed = new Map([['review:a', 100], ['attention:a', 200], ['completed:b', 100]])
    expect(attentionItems([session('a', 'idle'), session('b', 'completed')], [], [], dismissed)).toEqual([])
    expect(attentionItems([session('a', 'idle', { lastActivityAt: 101 })], [], [], dismissed)).toHaveLength(1)
    expect(attentionItems([session('a', 'idle')], [], [{ ...hold, sessionId: 'a' }], dismissed)).toHaveLength(1)
  })
})
