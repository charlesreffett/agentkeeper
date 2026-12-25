import { expect, it } from 'vitest'
import { DEFAULT_ENDPOINTS, effectiveEndpoint } from './endpoint-settings'

it('serves plain HTTP only where it is allowed', () => {
  for (const mode of ['loopback', 'lan', 'proxy'] as const) {
    const settings = { ...DEFAULT_ENDPOINTS.mobile, enabled: true, mode }
    expect(effectiveEndpoint(settings, false).tls).toEqual({ kind: 'self-signed' })
    expect(effectiveEndpoint(settings, true).tls).toEqual({ kind: 'none' })
  }
  const own = { ...DEFAULT_ENDPOINTS.mcp, tls: { kind: 'user' as const, certPath: '/c', keyPath: '/k' } }
  expect(effectiveEndpoint(own, false)).toEqual(own)
})
