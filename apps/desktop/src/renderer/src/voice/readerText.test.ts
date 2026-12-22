import { expect, it } from 'vitest'
import { matchChunk, wordsOf, type Word } from './readerText'

const page = (text: string) => wordsOf(text).map((t, i) => ({ text: t, start: i, end: i + 1 }) as Word)

it('finds consecutive spoken sentences in the page in order', () => {
  const words = page('First idea here. Second idea here. Third idea here.')
  const first = matchChunk(words, wordsOf('First idea here.'), 0)!
  expect(first).toEqual({ start: 0, end: 2 })
  expect(matchChunk(words, wordsOf('Second idea here.'), first.end + 1)).toEqual({ start: 3, end: 5 })
})

it('tolerates speech that shortened a link and starts from a later cursor', () => {
  const words = page('See it. See https://example.com/docs/guide for details now.')
  expect(matchChunk(words, wordsOf('See example.com for details now.'), 2)).toEqual({ start: 2, end: 10 })
})

it('reports nothing for spoken placeholders that are not on the page', () => {
  expect(matchChunk(page('Before. After.'), wordsOf('Code block omitted.'), 0)).toBeNull()
})
