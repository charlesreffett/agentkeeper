import { describe, expect, it } from 'vitest'
import { assertOpenCodeTurnCompleted, opencodeVariants } from './opencode'

describe('OpenCode turn completion', () => {
  it('rejects a dropped event stream that has no terminal result', () => {
    expect(() => assertOpenCodeTurnCompleted(false)).toThrow(
      'OpenCode event stream ended before the turn completed',
    )
  })

  it('accepts a stream with a terminal result', () => {
    expect(() => assertOpenCodeTurnCompleted(true)).not.toThrow()
  })
})

describe('OpenCode effort variants', () => {
  it('lists the variant names a model reports', () => {
    expect(opencodeVariants({ variants: { none: {}, low: {}, high: {} } })).toEqual(['none', 'low', 'high'])
    expect(opencodeVariants({ variants: {} })).toEqual([])
    expect(opencodeVariants({})).toEqual([])
  })
})
