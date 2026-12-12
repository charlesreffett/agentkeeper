import { it, vi, expect, afterEach } from 'vitest'
import { remoteSpeech } from './index'
vi.mock('../../secrets', () => ({ secrets: { get: async () => 'test', has: async () => true } }))
afterEach(() => {
  vi.unstubAllGlobals()
})
it.each(['elevenlabs', 'openai-speech'])('streams %s audio', async (id) => {
  const fetch = vi.fn(async () => new Response(new Uint8Array([4, 5])))
  vi.stubGlobal('fetch', fetch)
  const engine = remoteSpeech(id, id, 'https://test')
  const stream = engine.synthesize('hello', { signal: new AbortController().signal, voiceId: 'a' })
  expect((await stream[Symbol.asyncIterator]().next()).value.bytes.byteLength).toBe(2)
  expect(fetch).toHaveBeenCalledWith(
    'https://test/v1/' + (id === 'elevenlabs' ? 'text-to-speech/a/stream' : 'audio/speech'),
    expect.anything(),
  )
})
