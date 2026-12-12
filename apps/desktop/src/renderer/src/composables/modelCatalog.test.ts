import { describe, expect, it } from 'vitest'
import { findModelOption, formatContextWindow, type ModelOption } from './useModelsQuery'
import { resolveModelSelectionState } from './useHarnessCapabilities'

describe('model catalog presentation', () => {
  it('formats provider context metadata compactly and omits unknown values', () => {
    expect(formatContextWindow(200_000)).toBe('200K context')
    expect(formatContextWindow(1_000_000)).toBe('1M context')
    expect(formatContextWindow(undefined)).toBeUndefined()
  })

  it('allows switching between turns and after usage-limit errors', () => {
    expect(resolveModelSelectionState(false, 'running')).toEqual({
      enabled: false,
      reason: 'Wait for the current turn to finish before changing models.',
    })
    expect(resolveModelSelectionState(false, 'idle')).toEqual({ enabled: true })
    expect(resolveModelSelectionState(false, 'error')).toEqual({ enabled: true })
    expect(resolveModelSelectionState(false, 'inactive')).toEqual({ enabled: true })
    expect(resolveModelSelectionState(false, 'completed').enabled).toBe(false)
    expect(resolveModelSelectionState(true, 'running')).toEqual({ enabled: true })
  })

  it('matches transcript model ids against a catalog row resolved model', () => {
    const models: ModelOption[] = [{
      value: 'haiku',
      label: 'Haiku 4.5',
      shortLabel: 'haiku',
      resolvedModel: 'claude-haiku-4-5-20251001',
    }]

    expect(findModelOption(models, 'claude-haiku-4-5-20251001')?.label).toBe('Haiku 4.5')
  })
})
