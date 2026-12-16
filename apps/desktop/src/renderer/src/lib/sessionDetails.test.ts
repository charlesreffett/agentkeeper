import { describe, expect, it } from 'vitest'
import type { Agent } from '@shared/ipc-contract'
import { isPlanInterrupted, numstatPath, reconnectableAgents } from './sessionDetails'

const agent = (patch: Partial<Agent>) => ({ localId: 'a', sdkSessionId: 'sdk', status: 'idle', ...patch }) as Agent

describe('isPlanInterrupted', () => {
  it('flags a running plan whose session stopped', () => {
    for (const status of ['idle', 'suspended', 'error', 'inactive'] as const) {
      expect(isPlanInterrupted({ status: 'running' }, status)).toBe(true)
    }
  })

  it('ignores active sessions and plans that are not running', () => {
    expect(isPlanInterrupted({ status: 'running' }, 'running')).toBe(false)
    expect(isPlanInterrupted({ status: 'running' }, 'blocked')).toBe(false)
    expect(isPlanInterrupted({ status: 'complete' }, 'idle')).toBe(false)
    expect(isPlanInterrupted(null, 'idle')).toBe(false)
  })
})

describe('reconnectableAgents', () => {
  const failed = agent({ localId: 'b', status: 'error' })

  it('lists every failed agency agent that has an SDK session', () => {
    const neverStarted = agent({ localId: 'c', status: 'error', sdkSessionId: null })
    expect(reconnectableAgents([agent({}), failed, neverStarted], 'team')).toEqual([failed])
  })

  it('is empty outside an agency', () => {
    expect(reconnectableAgents([agent({}), failed], null)).toEqual([])
    expect(reconnectableAgents([failed], 'team')).toEqual([])
  })
})

describe('numstatPath', () => {
  it('returns the new path of a rename', () => {
    expect(numstatPath('src/a.ts')).toBe('src/a.ts')
    expect(numstatPath('old.ts => new.ts')).toBe('new.ts')
    expect(numstatPath('src/{old => new}/a.ts')).toBe('src/new/a.ts')
    expect(numstatPath('src/{ => lib}/a.ts')).toBe('src/lib/a.ts')
    expect(numstatPath('src/{lib => }/a.ts')).toBe('src/a.ts')
  })
})
