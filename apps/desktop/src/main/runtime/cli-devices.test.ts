import { describe, expect, it } from 'vitest'
import { formatDevices, pairingInput } from './cli-devices'

const flags = (entries: Record<string, string | true>) => new Map(Object.entries(entries))

describe('agentkeeperd pair', () => {
  it('defaults to a device that has to ask', () => {
    expect(pairingInput(flags({}))).toEqual({ scopes: ['read', 'control'], maxAccess: 'ask', enable: false })
  })

  it('reads scopes and access, and gives admin full access', () => {
    expect(pairingInput(flags({ scopes: 'read, control', access: 'edit', enable: true }))).toEqual({ scopes: ['read', 'control'], maxAccess: 'edit', enable: true })
    expect(pairingInput(flags({ scopes: 'admin' }))).toMatchObject({ scopes: ['admin'], maxAccess: 'full' })
    expect(() => pairingInput(flags({ scopes: true }))).toThrow('--scopes')
  })

  it('gives another computer everything, with nothing left to choose', () => {
    expect(pairingInput(flags({ computer: true, enable: true }))).toEqual({ scopes: ['owner'], maxAccess: 'full', enable: true })
    expect(() => pairingInput(flags({ computer: true, access: 'read' }))).toThrow('--computer')
  })

  it('prints device names without control characters', () => {
    const device = { id: 'd1', name: 'a\u001b[2Jb', scopes: ['read' as const], maxAccess: 'read' as const, pairedBy: null, createdAt: 1, lastUsedAt: null, connected: true }
    expect(formatDevices([device])).not.toContain('\u001b')
    expect(formatDevices([])).toBe('No paired devices.\n')
  })
})
