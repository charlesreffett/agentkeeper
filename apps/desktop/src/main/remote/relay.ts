import { createHmac, randomBytes } from 'node:crypto'
import http from 'node:http'
import tls from 'node:tls'
import type { Duplex } from 'node:stream'
import type { RemoteRelayStatus } from '../../shared/ipc-contract'
import { parseRelayLink, type RelayLink } from '../../shared/relay-link'
import { RelayClient, type RelayFailure } from '../relay/client'
import { relayLabel } from '../relay/protocol'
import { SECRET_KEYS, secrets } from '../secrets'
import { t } from '../translate'
import { certificateFingerprint, type TlsIdentity } from './certificate'
import { DEVICE_PATH } from './device-protocol'
import { upgradeDevice } from './device-server'
import { RemoteError } from './errors'
import { getTlsIdentity } from './tls-identity'

const HANDSHAKE_MS = 15_000

interface Stored {
  /** Names this runtime on every relay. Kept when a relay is removed, so that devices find it again. */
  seed: string
  link: string | null
}

let stored: Stored | null = null
let loading: Promise<void> | null = null
let client: { key: string; stop: () => void } | null = null
let state: Pick<RemoteRelayStatus, 'state' | 'error'> = { state: 'waiting', error: null }

export function loadRelay(): Promise<void> {
  loading ??= secrets.get(SECRET_KEYS.remoteRelay).then((value) => {
    if (value) try { stored = JSON.parse(value) as Stored } catch { /* configure it again */ }
  }, (error: unknown) => {
    loading = null
    console.error('[remote] could not read the relay:', error)
  })
  return loading
}

const current = (): RelayLink | null => (stored?.link ? parseRelayLink(stored.link) : null)
// A relay learns the secret for its own name only, not for the same runtime elsewhere.
const secretFor = ({ domain }: RelayLink) => createHmac('sha256', stored!.seed).update(domain).digest('base64url')

/** Where devices reach this runtime through the relay, whether or not it is connected right now. */
export function relayUrl(): string | null {
  const link = current()
  return link && `https://${relayLabel(secretFor(link))}.${link.domain}${link.port === 443 ? '' : `:${link.port}`}`
}

export function relayStatus(): RemoteRelayStatus | null {
  const link = current()
  return link && { domain: link.domain, url: relayUrl()!, ...state }
}

export async function setRelayLink(value: string | null): Promise<void> {
  await loadRelay()
  if (value !== null && !parseRelayLink(value)) throw new RemoteError(400, t('errors.remote.relayLink'))
  if (!stored && value === null) return
  stored = { seed: stored?.seed ?? randomBytes(32).toString('base64url'), link: value?.trim() ?? null }
  await secrets.set(SECRET_KEYS.remoteRelay, JSON.stringify(stored))
}

/** After a reset, whatever used the old name is gone too. */
export function forgetRelay(): void {
  stored = null
  stopRelay()
}

export function stopRelay(): void {
  client?.stop()
  client = null
}

/** Connects while devices can sign in, and only with the certificate they pin. */
export async function syncRelay(endpoint: { running: boolean; selfSigned: boolean }): Promise<void> {
  const link = current()
  if (!link || !endpoint.running || !endpoint.selfSigned) {
    stopRelay()
    state = endpoint.running && !endpoint.selfSigned
      ? { state: 'error', error: t('errors.remote.relayNeedsCertificate') }
      : { state: 'waiting', error: null }
    return
  }
  const identity = await getTlsIdentity()
  const key = `${stored!.link} ${certificateFingerprint(identity.cert)}`
  if (client?.key === key) return
  stopRelay()
  const accept = visitorServer(identity, new URL(relayUrl()!).hostname)
  const relay = new RelayClient({
    link,
    secret: secretFor(link),
    onVisitor: accept,
    onState: (next, failure) => {
      if (client?.key !== key) return
      // Keeps the reason on screen while it is tried again.
      if (failure) {
        console.warn(`[remote] relay ${link.domain}: ${failure.message}`)
        state = { state: 'error', error: explain(failure.kind, failure.message) }
      } else if (next === 'connected' || state.state !== 'error') state = { state: next, error: null }
    },
  })
  state = { state: 'connecting', error: null }
  client = { key, stop: () => relay.stop() }
}

function explain(kind: RelayFailure, message: string): string {
  switch (kind) {
    case 'certificate': return t('errors.remote.relayCertificate')
    case 'key': return t('errors.remote.relayKey')
    case 'protocol': return t('errors.remote.relayProtocol')
    case 'full': return t('errors.remote.relayFull')
    case 'replaced': return t('errors.remote.relayReplaced')
    default: return t('errors.remote.relayUnreachable', { reason: message })
  }
}

/**
 * Serves what arrives through the relay. Only paired devices, which sign with
 * their own key, get through: the phone API and MCP accept bearer tokens, and
 * those stay off a public address.
 */
export function visitorServer(identity: TlsIdentity, host: string): (stream: Duplex, address: string) => void {
  const secureContext = tls.createSecureContext({ ...identity, minVersion: 'TLSv1.2' }) // i18n-ignore: protocol
  const fingerprint = certificateFingerprint(identity.cert)
  const visitors = new WeakMap<Duplex, { address: string; timer: ReturnType<typeof setTimeout> }>()
  const server = http.createServer((_req, res) => { res.writeHead(404, { Connection: 'close' }).end() })
  server.on('upgrade', (req, socket, head) => {
    const visitor = visitors.get(socket)
    clearTimeout(visitor?.timer)
    socket.on('error', () => socket.destroy())
    const named = req.headers.host?.toLowerCase().replace(/:\d+$/, '') === host
    if (!named || req.url?.split('?')[0] !== DEVICE_PATH) { socket.destroy(); return }
    try {
      upgradeDevice(req, socket, head, { clientAddress: visitor?.address ?? '', local: false }, fingerprint)
    } catch (error) {
      console.error('[remote] relay upgrade failed:', error)
      socket.destroy()
    }
  })
  return (stream, address) => {
    const secure = new tls.TLSSocket(stream as tls.TLSSocket, { isServer: true, secureContext })
    // Runs until the upgrade: this server never listens, so Node does not time its requests.
    const timer = setTimeout(() => stream.destroy(), HANDSHAKE_MS)
    visitors.set(secure, { address, timer })
    secure.on('error', () => stream.destroy())
    secure.once('close', () => { clearTimeout(timer); stream.destroy() })
    secure.once('secure', () => server.emit('connection', secure))
  }
}
