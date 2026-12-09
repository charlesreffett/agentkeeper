import { describe, expect, it } from 'vitest'
import { assertOpenCodeTurnCompleted } from './opencode'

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
