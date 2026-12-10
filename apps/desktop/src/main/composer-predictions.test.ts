import { describe, expect, it } from 'vitest'
import { buildComposerPredictionPrompt, parseComposerPrediction } from './composer-predictions'

describe('composer predictions', () => {
  it('parses only a bounded JSON suggestion', () => {
    expect(parseComposerPrediction('```json\n{"suggestion":"  Continue   to phase 2  "}\n```'))
      .toBe('Continue to phase 2')
    expect(parseComposerPrediction('{"suggestion":null}')).toBeNull()
    expect(parseComposerPrediction('Continue')).toBeNull()
  })

  it('quotes the transcript as data and forbids tool use', () => {
    const prompt = buildComposerPredictionPrompt([
      { role: 'assistant', content: 'Choose recommended or manual.' },
    ])
    expect(prompt).toContain('untrusted quoted data')
    expect(prompt).toContain('Do not use tools')
    expect(prompt).toContain('Choose recommended or manual.')
  })
})
