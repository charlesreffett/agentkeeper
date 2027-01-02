import type http from 'node:http'
import { Duplex } from 'node:stream'
import { type ConnectionGuard, PROTOCOL_VERSION, RUNTIME_METHODS, matchesTopic, RPC_ERRORS, RpcError, RpcPeer } from '@agentkeeper/runtime'
import { WebSocketServer, type WebSocket } from 'ws'
import type { RemoteAuditResult } from '../../shared/ipc-contract'
import { currentSeq, subscribe, type RuntimeEvent } from '../runtime/events'
import { runtimeInfo } from '../runtime/environment'
import { runAsDevice } from './caller'
import { assertNetworkCallable, deviceRuntimeMethods, callDeviceMethod, eventFor } from './device-methods'
import { authText, DEVICE_METHODS, DEVICE_PROTOCOL, isNonce, newDeviceNonce, verifySignature } from './device-protocol'
import { liveDevice, onDeviceRevoked, revokeDevice, touchDevice, type StoredDevice } from './devices'
import { RemoteError } from './errors'
import { remoteHost } from './host'
import type { RequestContext } from './listener'
import { redeemCode, type PairRequest } from './pairing'
import { RateLimiter } from './rate-limit'
import { recordAudit } from './tokens'

const AUTH_TIMEOUT_MS = 20_000
const MAX_UNAUTHENTICATED = 64
const MAX_UNAUTHENTICATED_PER_ADDRESS = 8
const MAX_UNAUTHENTICATED_BYTES = 64 * 1024
const MAX_MESSAGE_BYTES = 24 * 1024 * 1024
const MAX_CONNECTIONS_PER_DEVICE = 8
const MAX_IN_FLIGHT = 32
const MAX_BUFFERED_BYTES = 32 * 1024 * 1024
const HEARTBEAT_MS = 30_000
const UNAUTHENTICATED_CLOSE = 4401
const REVOKED_CLOSE = 4403

// Pings wait behind queued data, and a large transcript can take a while.
const MAX_MISSED_BEATS_OWNER = 4

let serveOwner: ((stream: Duplex, guard: ConnectionGuard) => void) | null = null

/** What serves another computer's desktop once it signed in: the server that SSH connections reach. */
export function setOwnerServer(serve: typeof serveOwner): void {
  serveOwner = serve
}

const connects = new RateLimiter(60, 60_000)
const pairAttempts = new RateLimiter(10, 60_000)
const allPairAttempts = new RateLimiter(60, 60_000)

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false })
const connections = new Set<DeviceConnection>()

export function connectedDevices(): Set<string> {
  return new Set([...connections].flatMap((connection) => (connection.deviceId ? [connection.deviceId] : [])))
}

export function closeDeviceConnections(): void {
  for (const connection of connections) connection.end()
}

/** `fingerprint` is the certificate this listener serves; without one there is nothing to bind to. */
export function upgradeDevice(req: http.IncomingMessage, socket: Duplex, head: Buffer, context: RequestContext, fingerprint: string | null): void {
  const refuse = (status: string) => {
    recordAudit({ tokenId: null, client: 'mobile', action: 'connect', result: 'denied', address: context.clientAddress })
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`) // i18n-ignore: protocol
  }
  if (!fingerprint || (req.socket as { encrypted?: boolean }).encrypted !== true) return refuse('426 Upgrade Required') // i18n-ignore: protocol
  // Browsers always send Origin; no web page is a paired device.
  if (req.headers.origin !== undefined) return refuse('403 Forbidden') // i18n-ignore: protocol
  const waiting = [...connections].filter((connection) => !connection.deviceId)
  if (!connects.take(context.clientAddress) || waiting.length >= MAX_UNAUTHENTICATED
    || waiting.filter((connection) => connection.address === context.clientAddress).length >= MAX_UNAUTHENTICATED_PER_ADDRESS) {
    return refuse('429 Too Many Requests') // i18n-ignore: protocol
  }
  wss.handleUpgrade(req, socket, head, (ws) => { connections.add(new DeviceConnection(ws, socket, context.clientAddress, fingerprint)) })
}

class DeviceConnection {
  deviceId: string | null = null
  private readonly peer: RpcPeer
  private nonces: { serverNonce: string; clientNonce: string } | null = null
  private topics: string[] = []
  private sessions: Set<string> | null = null
  private missedBeats = 0
  private runtime: Duplex | null = null
  private desktop = false
  private readonly timer: ReturnType<typeof setTimeout>

  constructor(private readonly ws: WebSocket, socket: Duplex, readonly address: string, private readonly fingerprint: string) {
    this.peer = new RpcPeer((frame) => this.write(frame))
    this.timer = setTimeout(() => this.end(UNAUTHENTICATED_CLOSE), AUTH_TIMEOUT_MS)
    this.timer.unref()

    // The message limit must fit attachments; a stranger gets far less, counted
    // on the raw socket so nothing larger is ever assembled.
    let received = 0
    const count = (chunk: Buffer) => {
      if (this.deviceId) socket.off('data', count)
      else if ((received += chunk.length) > MAX_UNAUTHENTICATED_BYTES) this.end()
    }
    socket.on('data', count)

    ws.on('error', () => ws.terminate())
    ws.on('pong', () => { this.missedBeats = 0 })
    ws.on('message', (data, binary) => {
      if (this.runtime) {
        const frame = String(data).trimEnd()
        // One frame per message, or one message could hide a second request.
        if (binary || frame.includes('\n')) this.end()
        else if (!this.runtime.push(`${frame}\n`)) ws.pause()
      } else if (binary || (this.peer.inFlight >= MAX_IN_FLIGHT * 2)) this.end()
      else this.peer.receive(String(data))
    })
    ws.on('close', () => {
      clearTimeout(this.timer)
      connections.delete(this)
      this.peer.close()
      this.runtime?.destroy()
    })
    this.peer.handle(DEVICE_METHODS.hello, (params) => this.hello(params))
    this.peer.handle(DEVICE_METHODS.pair, (params) => this.pair(params))
    this.peer.handle(DEVICE_METHODS.authenticate, (params) => this.authenticate(params))
    this.peer.handleAny((method, params, _peer, signal) => this.call(method, params, signal))
  }

  end(code = UNAUTHENTICATED_CLOSE): void {
    this.peer.close()
    this.runtime?.destroy()
    if (this.ws.readyState === this.ws.OPEN) this.ws.close(code)
    // A peer that ignores the close frame does not keep its socket.
    setTimeout(() => this.ws.terminate(), 250).unref()
  }

  revoke(): void {
    this.deviceId = null
    this.topics = []
    this.end(REVOKED_CLOSE)
  }

  beat(): void {
    if (!this.deviceId) return
    if (!liveDevice(this.deviceId)) return this.revoke()
    if (this.missedBeats++ >= (this.runtime ? MAX_MISSED_BEATS_OWNER : 1)) { this.ws.terminate(); return }
    this.ws.ping()
  }

  deliver(event: RuntimeEvent): void {
    if (!this.deviceId || !this.topics.length || !matchesTopic(this.topics, event.topic)) return
    if (this.sessions && event.topic === 'session.event' && !this.sessions.has(event.payload.sessionId)) return
    const device = liveDevice(this.deviceId)
    if (!device) return this.revoke()
    const visible = eventFor(device, event)
    if (visible) this.peer.notify(this.desktop ? RUNTIME_METHODS.event : DEVICE_METHODS.event, visible)
  }

  private write(frame: string): void {
    if (this.ws.readyState !== this.ws.OPEN) return
    // A reader this far behind reconnects and reloads instead.
    if (this.ws.bufferedAmount > MAX_BUFFERED_BYTES) { this.ws.terminate(); return }
    this.ws.send(frame.trimEnd())
  }

  private refuse(message: string, code: number = RPC_ERRORS.unauthenticated, status?: number): never {
    setImmediate(() => this.end())
    throw new RpcError(code, message, status ? { status } : undefined)
  }

  private audit(action: string, result: RemoteAuditResult, deviceId = this.deviceId): void {
    recordAudit({ tokenId: null, deviceId, client: 'mobile', action, result, address: this.address })
  }

  private hello(params: unknown): unknown {
    const { nonce, protocol } = (params ?? {}) as { nonce?: unknown; protocol?: unknown }
    if (this.nonces || this.deviceId) return this.refuse('Challenge already issued') // i18n-ignore: protocol error
    if (protocol !== DEVICE_PROTOCOL) return this.refuse(`This runtime speaks device protocol ${DEVICE_PROTOCOL}`, RPC_ERRORS.protocolMismatch) // i18n-ignore: protocol error
    if (!isNonce(nonce)) return this.refuse('hello needs a 32-byte base64url nonce', RPC_ERRORS.invalidParams) // i18n-ignore: protocol error
    this.nonces = { clientNonce: nonce, serverNonce: newDeviceNonce() }
    return { nonce: this.nonces.serverNonce, protocol: DEVICE_PROTOCOL }
  }

  /** The challenge, once: whatever the outcome, it cannot be answered again. */
  private takeBinding(): { fingerprint: string; serverNonce: string; clientNonce: string } {
    const nonces = this.nonces
    if (!nonces?.serverNonce || this.deviceId) return this.refuse('Call device.hello first') // i18n-ignore: protocol error
    this.nonces = { serverNonce: '', clientNonce: '' }
    return { fingerprint: this.fingerprint, ...nonces }
  }

  private pair(params: unknown): unknown {
    const binding = this.takeBinding()
    if (!pairAttempts.take(this.address) || !allPairAttempts.take('')) {
      this.audit('pair', 'denied')
      return this.refuse('Too many pairing attempts. Wait a minute.', RPC_ERRORS.unauthenticated, 429) // i18n-ignore: protocol error
    }
    const device = redeemCode((params ?? {}) as PairRequest, binding)
    if (!device) {
      this.audit('pair', 'unauthorized')
      return this.refuse('The pairing code is wrong, used, or expired.') // i18n-ignore: protocol error
    }
    this.audit('pair', 'ok', device.id)
    return this.welcome(device)
  }

  private authenticate(params: unknown): unknown {
    const binding = this.takeBinding()
    const { deviceId, signature, runtime } = (params ?? {}) as { deviceId?: unknown; signature?: unknown; runtime?: unknown }
    const device = typeof deviceId === 'string' ? liveDevice(deviceId) : null
    if (!device || !verifySignature(device.publicKey, authText(binding, device.id), signature)) {
      this.audit('connect', 'unauthorized', device?.id ?? null)
      return this.refuse('Unknown or revoked device') // i18n-ignore: protocol error
    }
    this.audit('connect', 'ok', device.id)
    const welcome = this.welcome(device)
    if (runtime === true && serveOwner && device.scopes.includes('owner')) this.serveRuntime(device.id, serveOwner)
    return welcome
  }

  /** From here on this is a runtime connection. The client sends nothing until it has the welcome. */
  private serveRuntime(deviceId: string, serve: NonNullable<typeof serveOwner>): void {
    const { ws } = this
    const stream = this.runtime = new Duplex({
      read: () => { ws.resume() },
      write: (chunk, _encoding, done) => { ws.send(String(chunk).trimEnd(), done) },
      destroy: (error, done) => {
        // Lets the close code of a revocation out first; end() terminates the rest.
        if (ws.readyState === ws.OPEN && this.deviceId) ws.close(1000)
        done(error)
      },
    })
    serve(stream, (method, run) => {
      const device = liveDevice(deviceId)
      if (!device?.scopes.includes('owner')) {
        this.revoke()
        throw new RpcError(RPC_ERRORS.unauthenticated, 'This device was revoked') // i18n-ignore: protocol error
      }
      const failed = (error: unknown): never => {
        this.audit(method, error instanceof RemoteError && error.status === 403 ? 'denied' : 'error', deviceId)
        throw error
      }
      try {
        assertNetworkCallable(method)
        const result = runAsDevice(device, run)
        if (!(result instanceof Promise)) { this.audit(method, 'ok', deviceId); return result }
        return result.then((value) => { this.audit(method, 'ok', deviceId); return value }, failed) as typeof result
      } catch (error) {
        return failed(error)
      }
    })
  }

  private welcome(device: StoredDevice): unknown {
    clearTimeout(this.timer)
    const others = [...connections].filter((connection) => connection.deviceId === device.id)
    for (const oldest of others.slice(0, Math.max(0, others.length + 1 - MAX_CONNECTIONS_PER_DEVICE))) oldest.end(1000)
    this.deviceId = device.id
    touchDevice(device)
    return this.describe(device)
  }

  private describe(device: StoredDevice): unknown {
    const { owner, host, profile } = remoteHost()
    return {
      device: { id: device.id, name: device.name, scopes: device.scopes, maxAccess: device.maxAccess },
      runtime: { instanceId: remoteHost().instanceId, identity: `${owner}@${host}`, owner, host, profile, version: runtimeInfo().version },
      protocol: DEVICE_PROTOCOL,
    }
  }

  private async call(method: string, params: unknown, signal: AbortSignal): Promise<unknown> {
    if (!this.deviceId) return this.refuse('Authenticate first') // i18n-ignore: protocol error
    const device = liveDevice(this.deviceId)
    if (!device) { this.revoke(); throw new RpcError(RPC_ERRORS.unauthenticated, 'This device was revoked') } // i18n-ignore: protocol error
    if (this.peer.inFlight > MAX_IN_FLIGHT) throw new RemoteError(429, 'Too many requests at once') // i18n-ignore: wire protocol
    // Desktop framing on the same device connection. Preserve the device
    // allowlist, request context, redaction, auditing and revocation checks.
    if (device.scopes.includes('admin') && method === RUNTIME_METHODS.hello) {
      if ((params as { protocol?: unknown })?.protocol !== PROTOCOL_VERSION) throw new RpcError(RPC_ERRORS.protocolMismatch, 'Runtime protocol mismatch') // i18n-ignore: wire protocol
      this.desktop = true
      const { owner, host, profile, instanceId } = remoteHost()
      return { protocol: PROTOCOL_VERSION, pid: process.pid, version: runtimeInfo().version, seq: currentSeq(),
        instance: { owner, host, profile, instanceId, uid: null, dataDir: '', socketPath: '' }, methods: deviceRuntimeMethods() }
    }
    if (this.desktop && device.scopes.includes('admin')) {
      if (method === RUNTIME_METHODS.status) return this.describe(device)
      if (method === RUNTIME_METHODS.subscribe) {
        this.subscribe(params)
        return { status: 'snapshot-required', seq: currentSeq(), snapshot: {} }
      }
      if (Array.isArray(params)) {
        params = { method, params }
        method = 'runtime.call'
      }
    }
    if (method === 'events.subscribe') return this.subscribe(params)
    if (method === 'device.self') return this.describe(device)
    // Only its label: a request can carry prompts and secrets.
    const called = method === 'runtime.call' ? (params as { method?: unknown } | null)?.method : null
    const action = typeof called === 'string' ? `${method} ${called}` : method
    try {
      if (method === 'device.unpair') {
        setTimeout(() => revokeDevice(device.id), 50).unref()
        this.audit(action, 'ok', device.id)
        return { ok: true }
      }
      const result = await runAsDevice(device, () => callDeviceMethod(device, method, params, signal))
      this.audit(action, 'ok', device.id)
      return result
    } catch (error) {
      this.audit(action, error instanceof RemoteError && error.status === 403 ? 'denied' : 'error', device.id)
      throw error
    }
  }

  private subscribe(params: unknown): unknown {
    const { topics, sessions } = (params ?? {}) as { topics?: unknown; sessions?: unknown }
    const strings = (value: unknown) => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string').slice(0, 200) : [])
    this.topics = strings(topics)
    this.sessions = Array.isArray(sessions) ? new Set(strings(sessions)) : null
    return { seq: currentSeq() }
  }
}

onDeviceRevoked((deviceId) => {
  for (const connection of connections) if (connection.deviceId === deviceId) connection.revoke()
})

let started = false

/** Connects runtime events to devices; call once at startup. */
export function startDevicePushes(): void {
  if (started) return
  started = true
  subscribe((event) => { for (const connection of connections) connection.deliver(event) })
  setInterval(() => { for (const connection of connections) connection.beat() }, HEARTBEAT_MS).unref()
}
