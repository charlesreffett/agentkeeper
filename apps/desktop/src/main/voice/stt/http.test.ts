import { it, expect, vi, afterEach } from 'vitest'
import { httpStt, wav } from './http'
vi.mock('../../secrets', () => ({ secrets: { get: async () => null } }))
afterEach(() => {
  vi.unstubAllGlobals()
})
it('wraps mono PCM and posts multipart', async () => {
  const fetch = vi.fn(async () => Response.json({ text: 'hello' }))
  vi.stubGlobal('fetch', fetch)
  const pcm = new ArrayBuffer(4)
  expect(wav(pcm).readUInt32LE(24)).toBe(16000)
  expect(
    await httpStt('test', 'Test').transcribe(pcm, {
      endpoint: 'http://host/v1',
      signal: new AbortController().signal,
    }),
  ).toEqual({ text: 'hello' })
  expect(fetch).toHaveBeenCalledWith(
    'http://host/v1/audio/transcriptions',
    expect.objectContaining({ body: expect.any(FormData) }),
  )
})
it('reports key failures', async () => {
  vi.stubGlobal('fetch', async () => new Response(null, { status: 401 }))
  await expect(
    httpStt('deepgram', 'Test', 'https://example.org').transcribe(new ArrayBuffer(4), {
      signal: new AbortController().signal,
    }),
  ).rejects.toThrow('API key')
})
