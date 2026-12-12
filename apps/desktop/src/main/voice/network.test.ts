import { it, expect, vi, afterEach } from 'vitest'
import { request } from './network'
vi.mock('../secrets', () => ({
  secrets: { get: async () => JSON.stringify({ origin: 'https://home.test', key: 'secret' }) },
}))
afterEach(() => {
  vi.unstubAllGlobals()
})
it('does not send credentials to replacement servers', async () => {
  const seen: (string | null)[] = []
  vi.stubGlobal('fetch', async (_: string, { headers }: { headers: Headers }) => {
    seen.push(headers.get('authorization'))
    return new Response()
  })
  for (const origin of ['https://home.test', 'http://home.test', 'https://other.test'])
    await request('server', origin + '/v1', null, new AbortController().signal)
  expect(seen).toEqual(['Bearer secret', null, null])
})
