import { expect, it } from 'vitest'
import { speakable, speechChunks } from './speakable'
const speech = (text: string) => speakable({ kind: 'assistant', content: [{ type: 'text', text }] })
it('uses only final assistant prose', () => {
  const event = {
    kind: 'assistant',
    content: [
      { type: 'thinking', thinking: 'secret' },
      { type: 'tool_result' },
      { type: 'tool_use' },
      { type: 'text', text: 'Answer.' },
    ],
  } as Parameters<typeof speakable>[0]
  expect(speakable(event)).toEqual(['Answer.'])
  for (const patch of [{ kind: 'user' }, { partial: true }, { isSidechain: true }])
    expect(speakable({ ...event, ...patch })).toEqual([])
})
it('reads link labels and headings', () =>
  expect(speech('# **See** [docs](https://example.org/long). Next!')).toEqual(['See docs.', 'Next!']))
it('omits code', () => expect(speech('~~~js\nsecret\n~~~\nDone.')).toEqual(['Code block omitted.', 'Done.']))
it('omits tables', () => expect(speech('| a | b |\n|---|---|\n|1|2|')).toEqual(['Table omitted.']))
it('shortens paths and links', () =>
  expect(speech('Try src/dir/file.ts at https://example.org/one/two.')).toEqual([
    'Try file.ts at example.org.',
  ]))
it('bounds long chunks', () => expect(speech('a'.repeat(900)).map((x) => x.length)).toEqual([400, 400, 100]))

it('reads rendered selections verbatim in bounded chunks', () => {
  expect(speechChunks('  src/dir/file.ts\n**literal**  ')).toEqual(['src/dir/file.ts **literal**'])
  expect(speechChunks('  ')).toEqual([])
  expect(speechChunks('x'.repeat(810)).map(chunk => chunk.length)).toEqual([400, 400, 10])
})
