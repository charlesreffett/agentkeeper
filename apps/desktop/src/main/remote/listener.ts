import fs from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import os from 'node:os'
import type { Duplex } from 'node:stream'
import type { RemoteListenerMode, RemoteTls } from '../../shared/ipc-contract'
import { t } from '../translate'
import { certificateFingerprint, identityMatches, type TlsIdentity } from './certificate'

export interface ListenerOptions {
  mode: RemoteListenerMode
  /** 0 picks a free port. */
  port: number
  /** LAN mode: interface address to bind; empty binds every interface. */
  lanAddress?: string
  tls?: RemoteTls
  /** Proxy mode: peers whose X-Forwarded-* headers are believed. */
  trustedProxies?: string[]
  /** Host names accepted besides the ones that always name this endpoint. */
  allowedHosts?: string[]
  /** LAN mode refuses plain HTTP unless the caller opts in. */
  allowInsecureLan?: boolean
  /**
   * LAN mode only: skip the Host check, for clients that reach this computer
   * through names the app cannot know (VPN and router DNS). Every route must
   * then require a bearer token, which a rebinding page does not have.
   */
  allowAnyHost?: boolean
  /** Supplies the key pair for `self-signed`. */
  selfSignedIdentity?: () => Promise<TlsIdentity>
}

/** What the listener established about a request before handing it over. */
export interface RequestContext {
  clientAddress: string
  /** True only for a direct connection from this computer, never through a proxy. */
  local: boolean
}

export interface ListenerHandlers {
  request(req: http.IncomingMessage, res: http.ServerResponse, context: RequestContext): void
  upgrade?(req: http.IncomingMessage, socket: Duplex, head: Buffer, context: RequestContext): void
}

/**
 * A running transport. Endpoints depend on this alone, so a tunnel or
 * domain-routed transport only has to produce the same shape.
 */
export interface Listener {
  readonly port: number
  readonly urls: string[]
  readonly fingerprint: string | null
  close(): Promise<void>
}

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '::1']
const FORWARDING_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip'] as const
const HOST_NAME = /^(?!-)[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})*$/

export function normalizeAddress(address: string | undefined): string {
  return (address ?? '').replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '').toLowerCase()
}

export function isLoopbackAddress(address: string | undefined): boolean {
  const normalized = normalizeAddress(address)
  return normalized === '::1' || (net.isIPv4(normalized) && normalized.startsWith('127.'))
}

/** Host part of a Host header without the port, or null when it is malformed. */
export function hostName(header: string | undefined): string | null {
  if (!header || /[\s/@?#\\,]/.test(header)) return null
  try {
    const name = new URL(`http://${header}`).hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
    return name || null
  } catch {
    return null
  }
}

export function localHostNames(): string[] {
  const name = os.hostname().toLowerCase().replace(/\.$/, '')
  if (!HOST_NAME.test(name)) return []
  const short = name.split('.')[0]!
  return [...new Set([name, short, `${short}.local`])]
}

export function lanInterfaces(): Array<{ name: string; address: string }> {
  return Object.entries(os.networkInterfaces()).flatMap(([name, addresses]) => (addresses ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .map((a) => ({ name, address: a.address })))
}

function first(header: string | string[] | undefined): string | undefined {
  return Array.isArray(header) ? header.join(',') : header
}

export type Admission = { ok: true; context: RequestContext } | { ok: false; status: 403 | 421; reason: string }

/** Decides whether a request may reach an endpoint at all, before any auth. */
export function admitRequest(
  req: Pick<http.IncomingMessage, 'headers'> & { socket: { remoteAddress?: string } },
  options: Pick<ListenerOptions, 'mode' | 'trustedProxies' | 'allowedHosts' | 'allowAnyHost'>,
): Admission {
  const peer = normalizeAddress(req.socket.remoteAddress)
  const forwarded = FORWARDING_HEADERS.some((name) => req.headers[name] !== undefined)
  const trusted = new Set((options.trustedProxies ?? []).map(normalizeAddress))
  const viaTrustedProxy = options.mode === 'proxy' && trusted.has(peer)

  let clientAddress = peer
  let hostHeader = first(req.headers.host)
  if (viaTrustedProxy) {
    // Each proxy appends the peer it saw, so the nearest untrusted hop from
    // the right is the only entry a client cannot forge.
    const hops = (first(req.headers['x-forwarded-for']) ?? '').split(',').map((hop) => normalizeAddress(hop.trim())).filter(Boolean)
    clientAddress = hops.reverse().find((hop) => !trusted.has(hop)) ?? peer
    hostHeader = first(req.headers['x-forwarded-host'])?.split(',').pop()?.trim() ?? hostHeader
  }

  const host = hostName(hostHeader)
  if (!host) return { ok: false, status: 421, reason: 'missing or malformed Host header' } // i18n-ignore: wire protocol
  if (!(options.mode === 'lan' && options.allowAnyHost)) {
    const allowed = new Set([...LOOPBACK_HOSTS, ...(options.allowedHosts ?? []).map((h) => h.toLowerCase())])
    if (options.mode === 'lan') for (const name of localHostNames()) allowed.add(name)
    // DNS rebinding needs a name, so on the LAN an IP literal is always safe.
    if (!allowed.has(host) && !(options.mode === 'lan' && net.isIP(host))) {
      return { ok: false, status: 421, reason: `host ${host} is not allowed` } // i18n-ignore: wire protocol
    }
  }

  // Native clients send no Origin. A browser page may only talk to the
  // endpoint it was itself served from.
  const origin = first(req.headers.origin)
  if (origin !== undefined) {
    let originHost: string | null = null
    try { originHost = new URL(origin).host.toLowerCase() } catch { /* "null" and malformed origins */ }
    if (!originHost || originHost !== hostHeader?.toLowerCase()) {
      return { ok: false, status: 403, reason: 'cross-origin request' }
    }
  }

  return {
    ok: true,
    context: { clientAddress, local: options.mode === 'loopback' && isLoopbackAddress(peer) && !forwarded },
  }
}

async function resolveTls(options: ListenerOptions): Promise<TlsIdentity | null> {
  const tls = options.tls ?? { kind: 'none' }
  if (tls.kind === 'none') {
    if (options.mode === 'lan' && !options.allowInsecureLan) throw new Error(t('errors.remote.lanNeedsTls'))
    return null
  }
  if (tls.kind === 'self-signed') {
    if (!options.selfSignedIdentity) throw new Error(t('errors.remote.certificateUnreadable'))
    return options.selfSignedIdentity()
  }
  let identity: TlsIdentity
  try {
    const [cert, key] = await Promise.all([fs.readFile(tls.certPath, 'utf8'), fs.readFile(tls.keyPath, 'utf8')])
    identity = { cert, key }
  } catch {
    throw new Error(t('errors.remote.certificateUnreadable'))
  }
  if (!identityMatches(identity)) throw new Error(t('errors.remote.certificateMismatch'))
  return identity
}

function bind(server: net.Server, port: number, host: string | undefined): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen({ port, ...(host ? { host } : {}) }, () => {
      server.off('error', reject)
      server.on('error', (error) => console.error('[remote] listener error:', error))
      resolve((server.address() as net.AddressInfo).port)
    })
  })
}

function urlFor(scheme: string, host: string, port: number): string {
  return `${scheme}://${net.isIPv6(host) ? `[${host}]` : host}:${port}`
}

export async function createListener(options: ListenerOptions, handlers: ListenerHandlers): Promise<Listener> {
  const identity = await resolveTls(options)
  const sockets = new Set<Duplex>()
  const servers: http.Server[] = []

  const create = (): http.Server => {
    const server = identity ? https.createServer({ ...identity, minVersion: 'TLSv1.2' }) : http.createServer() // i18n-ignore: wire protocol
    server.on('connection', (socket) => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
    })
    server.on('request', (req, res) => {
      const admission = admitRequest(req, options)
      if (admission.ok) {
        handlers.request(req, res, admission.context)
        return
      }
      console.warn(`[remote] refused ${req.method}: ${admission.reason}`)
      res.writeHead(admission.status, { 'Content-Type': 'application/json', Connection: 'close' })
      res.end(JSON.stringify({ error: admission.reason }))
    })
    server.on('upgrade', (req, socket, head) => {
      // An unhandled socket error here would crash the process.
      socket.on('error', () => socket.destroy())
      const admission = admitRequest(req, options)
      if (!admission.ok || !handlers.upgrade) { socket.destroy(); return }
      // Throwing from an event handler would take the whole app down, and
      // nothing here has been authenticated yet.
      try {
        handlers.upgrade(req, socket, head, admission.context)
      } catch (error) {
        console.error('[remote] upgrade failed:', error)
        socket.destroy()
      }
    })
    return server
  }

  const close = async () => {
    const closing = servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve())))
    // Upgraded sockets and keep-alive connections would hold close() open.
    for (const socket of sockets) socket.destroy()
    await Promise.all(closing)
  }

  let port = options.port
  try {
    const hosts = options.mode === 'lan' ? [options.lanAddress || undefined] : ['127.0.0.1', '::1']
    for (const host of hosts) {
      const server = create()
      try {
        port = await bind(server, port, host)
        servers.push(server)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (host === '::1' && (code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT')) continue
        if (code === 'EADDRINUSE') throw new Error(t('errors.remote.portInUse', { port: String(options.port) }))
        if (code === 'EADDRNOTAVAIL') throw new Error(t('errors.remote.addressUnavailable', { address: host ?? '' }))
        throw error
      }
    }
  } catch (error) {
    await close()
    throw error
  }

  const scheme = identity ? 'https' : 'http'
  const names = options.mode === 'lan'
    ? [...(options.lanAddress ? [options.lanAddress] : lanInterfaces().map((i) => i.address)), ...(options.allowedHosts ?? [])]
    : ['127.0.0.1']
  const local = (names.length ? names : ['127.0.0.1']).map((name) => urlFor(scheme, name, port))
  // Behind a proxy, clients use the proxy's public name and port.
  const proxied = options.mode === 'proxy' ? (options.allowedHosts ?? []).map((name) => `https://${name}`) : []
  return {
    port,
    urls: [...proxied, ...local],
    fingerprint: identity ? certificateFingerprint(identity.cert) : null,
    close,
  }
}
