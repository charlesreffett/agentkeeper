import { describe, expect, it, vi } from 'vitest'

vi.mock('./harness', () => ({ getHarness: () => ({ id: 'test' }), harnessRegistry: { list: () => [] } }))

import { resolvePermissionMode } from './permission-modes'

const modes = [
  { value: 'full', label: 'Full', isDefault: true },
  { value: 'manual', label: 'Manual', aliases: ['default'] },
  { value: 'think', label: 'Plan', plan: true },
]

describe('resolvePermissionMode', () => {
  it('keeps a mode the harness reports', () => {
    expect(resolvePermissionMode(modes, 'manual')).toBe('manual')
  })

  it('maps an id the harness has renamed', () => {
    expect(resolvePermissionMode(modes, 'default')).toBe('manual')
  })

  it('maps the generic plan request to the harness plan mode', () => {
    expect(resolvePermissionMode(modes, 'plan')).toBe('think')
  })

  it('uses the harness default for missing or foreign modes', () => {
    expect(resolvePermissionMode(modes, undefined)).toBe('full')
    expect(resolvePermissionMode(modes, 'bypassPermissions')).toBe('full')
  })

  it('falls back to the first non-plan mode when none is marked default', () => {
    expect(resolvePermissionMode([{ value: 'plan', label: 'Plan', plan: true }, { value: 'agent', label: 'Agent' }], 'x')).toBe('agent')
  })

  it('keeps an existing session on a mode that is not offered, but never falls back to one', () => {
    const gated = [
      { value: 'ask', label: 'Ask', requiresApproval: true, isDefault: true },
      { value: 'deny', label: 'Deny' },
    ]
    expect(resolvePermissionMode(gated, 'ask')).toBe('ask')
    expect(resolvePermissionMode(gated, undefined)).toBe('deny')
    expect(resolvePermissionMode([{ value: 'ask', label: 'Ask', requiresApproval: true }], undefined)).toBeUndefined()
  })

  it('sends nothing to a harness without modes', () => {
    expect(resolvePermissionMode([], 'bypassPermissions')).toBeUndefined()
  })
})
