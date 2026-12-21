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

it('uses Kokoro defaults and accepts either base URL shape', async () => {
  const fetch = vi.fn(async () => new Response(new Uint8Array([4, 5])))
  vi.stubGlobal('fetch', fetch)
  const engine = remoteSpeech('kokoro', 'Kokoro')
  for (const endpoint of ['http://localhost:8880', 'http://localhost:8880/v1/']) {
    for await (const chunk of engine.synthesize('hello', {
      endpoint, signal: new AbortController().signal,
    })) expect(chunk.mime).toBeTruthy()
    expect(fetch).toHaveBeenLastCalledWith('http://localhost:8880/v1/audio/speech',
      expect.objectContaining({ body: JSON.stringify({
        input: 'hello', model: 'kokoro', voice: 'af_bella', speed: 1, response_format: 'mp3',
      }) }))
  }
})

it('discovers Kokoro voices and checks connectivity without generating audio', async () => {
  const fetch = vi.fn(async () => Response.json({ voices: ['af_bella', 'af_sky'] }))
  vi.stubGlobal('fetch', fetch)
  const engine = remoteSpeech('kokoro', 'Kokoro')
  const cfg = { endpoint: 'http://localhost:8880/v1' }
  expect(await engine.listVoices(cfg)).toEqual([
    { id: 'af_bella', label: 'af_bella' }, { id: 'af_sky', label: 'af_sky' },
  ])
  expect(await engine.testConnection!(cfg)).toEqual({ ok: true })
  expect(fetch).toHaveBeenLastCalledWith('http://localhost:8880/v1/audio/voices',
    expect.objectContaining({ method: 'GET' }))
})

it('reports unreachable or invalid Kokoro servers', async () => {
  const engine = remoteSpeech('kokoro', 'Kokoro')
  const cfg = { endpoint: 'http://localhost:8880' }
  vi.stubGlobal('fetch', vi.fn(async () => { throw Error('private server details') }))
  expect(await engine.testConnection!(cfg)).toMatchObject({ ok: false })
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ unrelated: true })))
  expect(await engine.testConnection!(cfg)).toMatchObject({ ok: false })
})
