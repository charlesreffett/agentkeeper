import { expect, it } from 'vitest'
import { appendQuote } from './composerText'

it('preserves a draft and quotes every selected line before the reply', () => {
  expect(appendQuote('Existing', 'one\r\n\r\ntwo', 'reply\ncontinued'))
    .toBe('Existing\n\n> one\n> \n> two\n\nreply\ncontinued')
})

it('allows a quote alone and leaves the caret outside the blockquote', () => {
  expect(appendQuote('', 'one', '')).toBe('> one\n\n')
})
