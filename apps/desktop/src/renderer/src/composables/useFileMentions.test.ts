import { describe, expect, it } from 'vitest'
import { mentionAt } from './useFileMentions'

describe('mentionAt', () => {
  it('finds a token at the start of the text', () => {
    expect(mentionAt('@src/ma', 7)).toEqual({ start: 0, end: 7, query: 'src/ma' })
  })

  it('finds a token mid-sentence and extends end past the caret', () => {
    const text = 'look at @Messa please'
    expect(mentionAt(text, 12)).toEqual({ start: 8, end: 14, query: 'Mes' })
  })

  it('opens on a bare @', () => {
    expect(mentionAt('hi @', 4)).toEqual({ start: 3, end: 4, query: '' })
  })

  it('ignores @ inside a word', () => {
    expect(mentionAt('mail me@example.com', 19)).toBeNull()
  })

  it('ignores tokens the caret is not in', () => {
    expect(mentionAt('@file then more', 15)).toBeNull()
  })

  it('ignores a caret sitting just before the @', () => {
    expect(mentionAt('see @src/a.ts', 4)).toBeNull()
  })

  it('works after a newline', () => {
    expect(mentionAt('first\n@rea', 10)?.query).toBe('rea')
  })
})
