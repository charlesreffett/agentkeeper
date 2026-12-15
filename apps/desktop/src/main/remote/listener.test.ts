import { X509Certificate } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { certificateFingerprint, createSelfSignedIdentity, identityMatches } from './certificate'
import { admitRequest, createListener, hostName, isLoopbackAddress, type Listener, type ListenerOptions, type RequestContext } from './listener'

const open: Listener[] = []
afterEach(async () => { await Promise.all(open.splice(0).map((l) => l.close())) })

async function listen(options: ListenerOptions): Promise<{ listener: Listener; contexts: RequestContext[] }> {
  const contexts: RequestContext[] = []
  const listener = await createListener(options, {
    request(_req, res, context) { contexts.push(context); res.end('ok') },
  })
  open.push(listener)
  return { listener, contexts }
}

function get(port: number, options: http.RequestOptions & { host?: string; ca?: string } = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const client = options.ca ? https : http
    client.get({ host: '127.0.0.1', port, agent: false, ...options }, (res) => { res.resume(); resolve(res.statusCode!) }).on('error', reject)
  })
}

function admit(options: Parameters<typeof admitRequest>[1], remoteAddress: string, headers: http.IncomingHttpHeaders) {
  return admitRequest({ headers, socket: { remoteAddress } }, options)
}

describe('self-signed certificates', () => {
  it('produces a P-256 certificate that matches its key and names its hosts', () => {
    const identity = createSelfSignedIdentity(['localhost', '127.0.0.1', '::1', 'fe80::1:2', 'mac.local'])
    const cert = new X509Certificate(identity.cert)
    expect(identityMatches(identity)).toBe(true)
    expect(cert.verify(cert.publicKey)).toBe(true)
    expect(cert.publicKey.asymmetricKeyDetails?.namedCurve).toBe('prime256v1')
    expect(cert.checkHost('mac.local')).toBe('mac.local')
    for (const ip of ['127.0.0.1', '::1', 'fe80::1:2']) expect(cert.checkIP(ip)).toBe(ip)
    expect(cert.checkHost('evil.example')).toBeUndefined()
    expect(new Date(cert.validFrom).getTime()).toBeLessThan(Date.now())
    expect(certificateFingerprint(identity.cert)).toMatch(/^[0-9a-f]{64}$/)
  })

  it('rejects a certificate paired with another key', () => {
    const a = createSelfSignedIdentity(['a'])
    expect(identityMatches({ cert: a.cert, key: createSelfSignedIdentity(['b']).key })).toBe(false)
  })
})

describe('loopback mode', () => {
  it('binds both loopback families and nothing else', async () => {
    const { listener, contexts } = await listen({ mode: 'loopback', port: 0 })
    expect(await get(listener.port)).toBe(200)
    expect(await get(listener.port, { host: '::1' })).toBe(200)
    expect(contexts.every((c) => c.local)).toBe(true)
    const lan = Object.values(os.networkInterfaces()).flat().find((a) => a?.family === 'IPv4' && !a.internal)
    if (lan) await expect(get(listener.port, { host: lan.address })).rejects.toThrow()
  })

  it('blocks DNS rebinding and cross-origin browser requests', async () => {
    const { listener, contexts } = await listen({ mode: 'loopback', port: 0 })
    const host = `127.0.0.1:${listener.port}`
    expect(await get(listener.port, { headers: { host: `evil.example:${listener.port}` } })).toBe(421)
    expect(await get(listener.port, { headers: { host: 'localhost.evil.example' } })).toBe(421)
    expect(await get(listener.port, { headers: { host, origin: 'https://evil.example' } })).toBe(403)
    expect(await get(listener.port, { headers: { host, origin: 'http://127.0.0.1:1' } })).toBe(403)
    expect(await get(listener.port, { headers: { host, origin: 'null' } })).toBe(403)
    expect(contexts).toHaveLength(0)
    expect(await get(listener.port, { headers: { host, origin: `http://${host}` } })).toBe(200)
  })

  it('does not treat a forwarded request as local', () => {
    const result = admit({ mode: 'loopback' }, '127.0.0.1', { host: 'localhost', 'x-forwarded-for': '203.0.113.5' })
    expect(result).toMatchObject({ ok: true, context: { local: false } })
  })
})

describe('LAN mode', () => {
  it('refuses plain HTTP unless the caller opts in', async () => {
    await expect(listen({ mode: 'lan', port: 0 })).rejects.toThrow(/needs TLS/)
    const { listener } = await listen({ mode: 'lan', port: 0, allowInsecureLan: true })
    expect(await get(listener.port)).toBe(200)
  })

  it('accepts IP literals and configured names, and never counts as local', () => {
    const lan = { mode: 'lan' as const, allowedHosts: ['Desk.example'] }
    expect(admit(lan, '192.168.1.9', { host: '192.168.1.2:57372' })).toMatchObject({ ok: true, context: { local: false } })
    expect(admit(lan, '127.0.0.1', { host: '127.0.0.1' })).toMatchObject({ ok: true, context: { local: false } })
    expect(admit(lan, '192.168.1.9', { host: 'desk.example:57372' }).ok).toBe(true)
    expect(admit(lan, '192.168.1.9', { host: 'evil.example' }).ok).toBe(false)
    expect(admit({ ...lan, allowAnyHost: true }, '192.168.1.9', { host: 'mac.tailnet.ts.net' }).ok).toBe(true)
  })
})

describe('proxy mode', () => {
  const proxy = { mode: 'proxy' as const, trustedProxies: ['127.0.0.1', '10.0.0.2'], allowedHosts: ['agents.example'] }

  it('believes forwarding headers only from trusted proxies', () => {
    const headers = { host: 'agents.example', 'x-forwarded-for': '1.1.1.1, 198.51.100.7, 10.0.0.2' }
    // 1.1.1.1 was supplied by the client; the proxy chain appended the rest.
    expect(admit(proxy, '::ffff:127.0.0.1', headers)).toMatchObject({ ok: true, context: { clientAddress: '198.51.100.7', local: false } })
    expect(admit({ ...proxy, trustedProxies: [] }, '127.0.0.1', headers)).toMatchObject({ ok: true, context: { clientAddress: '127.0.0.1', local: false } })
  })

  it('checks the forwarded host, not only the internal one', () => {
    expect(admit(proxy, '127.0.0.1', { host: '127.0.0.1', 'x-forwarded-host': 'evil.example' }).ok).toBe(false)
    expect(admit(proxy, '127.0.0.1', { host: '127.0.0.1', 'x-forwarded-host': 'agents.example' }).ok).toBe(true)
  })
})

describe('TLS', () => {
  it('serves the self-signed identity and reports its fingerprint', async () => {
    const identity = createSelfSignedIdentity(['localhost', '127.0.0.1'])
    const { listener } = await listen({ mode: 'lan', port: 0, tls: { kind: 'self-signed' }, selfSignedIdentity: async () => identity })
    expect(listener.fingerprint).toBe(certificateFingerprint(identity.cert))
    expect(listener.urls.every((url) => url.startsWith('https://'))).toBe(true)
    expect(await get(listener.port, { ca: identity.cert })).toBe(200)
    await expect(get(listener.port, { ca: createSelfSignedIdentity(['127.0.0.1']).cert })).rejects.toThrow()
  })

  it('validates user certificates before listening', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-tls-'))
    const [a, b] = [createSelfSignedIdentity(['127.0.0.1']), createSelfSignedIdentity(['127.0.0.1'])]
    const certPath = path.join(dir, 'cert.pem')
    const keyPath = path.join(dir, 'key.pem')
    fs.writeFileSync(certPath, a.cert)
    fs.writeFileSync(keyPath, b.key)
    const tls = { kind: 'user' as const, certPath, keyPath }
    await expect(listen({ mode: 'loopback', port: 0, tls })).rejects.toThrow(/does not match/)
    await expect(listen({ mode: 'loopback', port: 0, tls: { ...tls, keyPath: '/missing' } })).rejects.toThrow(/could not be read/)
    fs.writeFileSync(keyPath, a.key)
    const { listener } = await listen({ mode: 'loopback', port: 0, tls })
    expect(await get(listener.port, { ca: a.cert })).toBe(200)
    fs.rmSync(dir, { recursive: true })
  })
})

it('reports a port conflict and releases ports on close', async () => {
  const { listener } = await listen({ mode: 'loopback', port: 0 })
  await expect(listen({ mode: 'loopback', port: listener.port })).rejects.toThrow(/already in use/)
  await listener.close()
  await listen({ mode: 'loopback', port: listener.port })
})

it('survives an upgrade handler that throws', async () => {
  const listener = await createListener({ mode: 'loopback', port: 0 }, {
    request: (_req, res) => { res.end('ok') },
    upgrade: () => { throw new Error('boom') },
  })
  try {
    await new Promise<void>((resolve) => {
      const req = http.request({ host: '127.0.0.1', port: listener.port, path: '//', headers: { Connection: 'Upgrade', Upgrade: 'websocket' } })
      req.on('error', () => resolve())
      req.end()
    })
    expect(await (await fetch(`http://127.0.0.1:${listener.port}/`)).text()).toBe('ok')
  } finally {
    await listener.close()
  }
})

it('parses host headers strictly', () => {
  expect(hostName('LOCALHOST:80')).toBe('localhost')
  expect(hostName('[::1]:80')).toBe('::1')
  for (const bad of [undefined, '', 'a b', 'user@localhost', 'localhost/evil', 'a,b']) expect(hostName(bad)).toBeNull()
  expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true)
  expect(isLoopbackAddress('192.168.0.1')).toBe(false)
})
