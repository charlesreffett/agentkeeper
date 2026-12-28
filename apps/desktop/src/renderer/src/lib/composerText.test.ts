import { expect, it } from 'vitest'
import { appendQuote, DictationRange } from './composerText'

it('preserves a draft and quotes every selected line before the reply', () => {
  expect(appendQuote('Existing', 'one\r\n\r\ntwo', 'reply\ncontinued'))
    .toBe('Existing\n\n> one\n> \n> two\n\nreply\ncontinued')
})

it('allows a quote alone and leaves the caret outside the blockquote', () => {
  expect(appendQuote('', 'one', '')).toBe('> one\n\n')
})

function field(value: string, start = value.length, end = start) {
  const el = {
    value, selectionStart: start, selectionEnd: end,
    setRangeText(this: { value: string }, text: string, from: number, to: number) {
      this.value = this.value.slice(0, from) + text + this.value.slice(to)
    },
    setSelectionRange(this: { selectionStart: number; selectionEnd: number }, from: number, to: number) { this.selectionStart = from; this.selectionEnd = to },
  }
  return el as unknown as HTMLTextAreaElement
}

it('rewrites one passage as more speech arrives', () => {
  const el = field('Fix this', 3)
  const range = new DictationRange()
  range.write(el, 'the')
  range.write(el, 'the bug in')
  expect(el.value).toBe('Fix the bug in this')
  expect(el.selectionStart).toBe('Fix the bug in'.length)
})

it('restores the replaced selection when discarded', () => {
  const el = field('keep old end', 5, 8)
  const range = new DictationRange()
  range.write(el, 'brand new')
  expect(el.value).toBe('keep brand new end')
  range.discard(el)
  expect(el.value).toBe('keep old end')
  expect(range.active).toBe(false)
})

it('follows edits around the passage and reports edits inside it', () => {
  const el = field('')
  const range = new DictationRange()
  range.write(el, 'hello')
  for (const next of ['hhello', 'hhello!']) {
    expect(range.rebase(el.value, next)).toBe(true)
    el.value = next
  }
  el.setSelectionRange(1, 1)
  range.write(el, 'hello there')
  expect(el.value).toBe('h hello there!')
  expect(el.selectionStart).toBe(1)
  expect(range.rebase(el.value, 'h help there!')).toBe(false)
  expect(range.rebase(el.value, '')).toBe(false)
})
