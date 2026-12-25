import { describe, expect, it, vi } from 'vitest'

vi.mock('../db/index', () => ({ getDb: vi.fn() }))

import { runAsDevice } from './caller'
import { resolveGrant } from './devices'
import { RateLimiter } from './rate-limit'
import { redactText } from './redact'

const status = (code: number) => expect.objectContaining({ status: code })

describe('resolveGrant', () => {
  it('makes the grant mean what it says', () => {
    expect(resolveGrant({ scopes: ['admin'], maxAccess: 'ask' })).toEqual({ scopes: ['read', 'control', 'admin'], maxAccess: 'full' })
    expect(resolveGrant({ scopes: ['control'], maxAccess: 'edit' })).toEqual({ scopes: ['read', 'control'], maxAccess: 'edit' })
    expect(resolveGrant({ scopes: ['read'], maxAccess: 'edit' })).toEqual({ scopes: ['read'], maxAccess: 'read' })
  })

  it('refuses unclear requests and full access without admin', () => {
    for (const input of [{}, { scopes: [], maxAccess: 'ask' }, { scopes: ['read', 'debug'], maxAccess: 'ask' }, { scopes: ['control'], maxAccess: 'full' }, { scopes: ['control'] }, { scopes: 'admin', maxAccess: 'full' }]) {
      expect(() => resolveGrant(input)).toThrow(status(400))
    }
  })

  it('never lets a device grant more than it holds', () => {
    const device = { id: 'd', scopes: ['read', 'control'] as const, maxAccess: 'ask' as const }
    const grant = (input: object) => runAsDevice(device, () => resolveGrant(input))
    expect(grant({ scopes: ['control'], maxAccess: 'ask' })).toMatchObject({ maxAccess: 'ask' })
    expect(() => grant({ scopes: ['control'], maxAccess: 'edit' })).toThrow(status(403))
    expect(() => grant({ scopes: ['admin'], maxAccess: 'full' })).toThrow(status(403))
  })
})

describe('RateLimiter', () => {
  it('limits each key per window and stays bounded', () => {
    const limiter = new RateLimiter(2, 1_000, 2)
    expect([limiter.take('a', 0), limiter.take('a', 1), limiter.take('a', 2), limiter.take('b', 2)]).toEqual([true, true, false, true])
    expect(limiter.take('c', 3)).toBe(false)
    expect(limiter.take('c', 1_001)).toBe(true)
    expect(limiter.take('b', 1_002)).toBe(true)
  })
})

it('masks pairing codes in logs, alone and inside a link', () => {
  const code = `akp_${'a'.repeat(12)}.${'b'.repeat(43)}`
  expect(redactText(`offer ${code} agentkeeper://pair?v=2&code=${code}`)).not.toMatch(/b{10}/)
})
