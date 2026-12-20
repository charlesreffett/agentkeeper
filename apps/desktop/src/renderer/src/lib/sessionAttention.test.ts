import { describe, expect, it } from 'vitest'
import type { UnifiedSession } from '@/composables/useUnifiedSessions'
import { sessionAttention } from './sessionAttention'
const session = (localId: string, status: UnifiedSession['status'], attentionRoles?: string[]) => ({ localId, status, title: localId, attentionRoles }) as UnifiedSession

describe('sessionAttention', () => {
  it('counts each urgent session once and includes role names', () => {
    expect(sessionAttention([
      session('blocked', 'blocked', ['Reviewer']),
      session('failed', 'error'),
      session('approval', 'running'),
      session('done', 'completed'),
      session('busy', 'running'),
    ], new Map([['blocked', 2], ['approval', 1]]))).toEqual({ count: 3, names: 'Reviewer, failed, approval' })
  })
  it('surfaces a blocked role while its session is running', () => {
    expect(sessionAttention([session('busy', 'running', ['Designer'])], new Map()).count).toBe(1)
  })
  it('clears when sessions resume and approvals are resolved', () => {
    expect(sessionAttention([session('busy', 'running')], new Map())).toEqual({ count: 0, names: '' })
  })
})
