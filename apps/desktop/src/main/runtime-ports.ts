import net from 'node:net'
import type { Duplex } from 'node:stream'
import { PortForwarder, splice, type ForwardConnection } from '@agentkeeper/runtime'
import type { ForwardedPort } from '../shared/browser'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '../shared/runtime-identity'
import { requireRuntimeId, runtimeLabel, RuntimeOfflineError } from './runtime-router'
import { PortBlockedError, SocksGateway } from './socks-gateway'
import { t } from './translate'

/** Enough to explain a broken page; a port scan must not fill the panel. */
const MAX_BLOCKED = 5

interface Preview {
  gateway: SocksGateway
  proxyPort: Promise<number>
  ports: Set<number>
  blocked: Set<number>
}

export interface RuntimePortsOptions {
  id: RuntimeId
  label: () => string
  connection: ForwardConnection
}

/**
 * Ports of one remote runtime's machine, as this desktop uses them: through a
 * gateway for in-app browser tabs, and as loopback listeners for everything
 * else on this computer. A port is reachable only while something here opened it.
 */
export class RuntimePorts {
  readonly id: RuntimeId
  private readonly forwarder: PortForwarder
  private readonly previews = new Map<string, Preview>()
  private readonly forwards = new Map<number, { server: net.Server; sockets: Set<net.Socket>; ready: Promise<number>; localPort: number | null }>()
  private readonly blockedListeners = new Set<(partition: string) => void>()
  private readonly forwardListeners = new Set<() => void>()

  constructor(private readonly options: RuntimePortsOptions) {
    this.id = options.id
    this.forwarder = new PortForwarder(options.connection)
  }

  get label(): string {
    return this.options.label()
  }

  // ─── Browser tabs ─────────────────────────────────────────────────────────

  /** The local proxy port that a browser partition must use for all traffic. */
  proxyFor(partition: string): Promise<number> {
    return this.preview(partition).proxyPort
  }

  openPort(partition: string, port: number): void {
    const preview = this.preview(partition)
    preview.blocked.delete(port)
    preview.ports.add(port)
    this.forwarder.open(port)
  }

  /** Ports pages of this partition tried without anyone having opened them. */
  blockedPorts(partition: string): number[] {
    return [...this.previews.get(partition)?.blocked ?? []]
  }

  onBlocked(listener: (partition: string) => void): () => void {
    this.blockedListeners.add(listener)
    return () => { this.blockedListeners.delete(listener) }
  }

  /** Closes a partition's ports. `forget` also ends its proxy, for partitions that never come back. */
  release(partition: string, forget: boolean): void {
    const preview = this.previews.get(partition)
    if (!preview) return
    preview.ports.clear()
    preview.blocked.clear()
    if (forget) {
      this.previews.delete(partition)
      preview.gateway.close()
    } else {
      preview.gateway.disconnect()
    }
    this.closeUnused()
  }

  // ─── Listeners on this computer ───────────────────────────────────────────

  /** Makes a runtime port reachable at 127.0.0.1 on a free port of this computer. */
  async forward(port: number): Promise<ForwardedPort> {
    let entry = this.forwards.get(port)
    if (!entry) {
      this.forwarder.open(port)
      const sockets = new Set<net.Socket>()
      const server = net.createServer({ allowHalfOpen: true }, (socket) => {
        sockets.add(socket)
        socket.on('close', () => sockets.delete(socket))
        socket.on('error', () => {})
        this.forwarder.connect(port).then((stream) => {
          if (socket.destroyed) stream.destroy()
          else splice(socket, stream)
        }, () => socket.resetAndDestroy())
      })
      const ready = new Promise<number>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port))
      })
      entry = { server, sockets, ready, localPort: null }
      this.forwards.set(port, entry)
    }
    try {
      entry.localPort = await entry.ready
    } catch (error) {
      this.stopForward(port)
      throw error
    }
    this.changed()
    return { port, localPort: entry.localPort }
  }

  stopForward(port: number): void {
    const entry = this.forwards.get(port)
    if (!entry) return
    this.forwards.delete(port)
    entry.server.close()
    for (const socket of entry.sockets) socket.destroy()
    this.closeUnused()
    this.changed()
  }

  listForwards(): ForwardedPort[] {
    return [...this.forwards].flatMap(([port, { localPort }]) => (localPort === null ? [] : [{ port, localPort }]))
  }

  onForwardsChanged(listener: () => void): () => void {
    this.forwardListeners.add(listener)
    return () => { this.forwardListeners.delete(listener) }
  }

  dispose(): void {
    for (const port of [...this.forwards.keys()]) this.stopForward(port)
    for (const partition of [...this.previews.keys()]) this.release(partition, true)
    this.forwarder.dispose()
  }

  private preview(partition: string): Preview {
    const existing = this.previews.get(partition)
    if (existing) return existing
    const gateway = new SocksGateway({ loopback: (host, port) => this.connect(preview, partition, host, port) })
    const preview: Preview = { gateway, proxyPort: gateway.listen(), ports: new Set(), blocked: new Set() }
    preview.proxyPort.catch(() => {})
    this.previews.set(partition, preview)
    return preview
  }

  private async connect(preview: Preview, partition: string, host: string, port: number): Promise<Duplex> {
    if (!preview.ports.has(port)) {
      if (preview.blocked.size < MAX_BLOCKED && !preview.blocked.has(port)) {
        preview.blocked.add(port)
        for (const listener of this.blockedListeners) listener(partition)
      }
      throw new PortBlockedError(`Port ${port} is not open`) // i18n-ignore: becomes a proxy reply code
    }
    return this.forwarder.connect(port, host)
  }

  private closeUnused(): void {
    const used = new Set(this.forwards.keys())
    for (const { ports } of this.previews.values()) for (const port of ports) used.add(port)
    this.forwarder.closeExcept(used)
  }

  private changed(): void {
    for (const listener of this.forwardListeners) listener()
  }
}

const byRuntime = new Map<RuntimeId, RuntimePorts>()

export function addRuntimePorts(ports: RuntimePorts): void {
  byRuntime.set(ports.id, ports)
}

export function takeRuntimePorts(runtimeId: RuntimeId): RuntimePorts | null {
  const ports = byRuntime.get(runtimeId) ?? null
  byRuntime.delete(runtimeId)
  return ports
}

/** Null when nothing is or can be forwarded: this computer, or a server without a connection. */
export function findPorts(runtimeId: RuntimeId): RuntimePorts | null {
  return byRuntime.get(runtimeId) ?? null
}

/**
 * Where `localhost` of a runtime leads; null when that is this computer.
 * Throws for a server without a connection, so that its addresses can never
 * fall back to this computer.
 */
export function runtimePorts(runtimeId: RuntimeId): RuntimePorts | null {
  if (runtimeId === LOCAL_RUNTIME_ID) return null
  const ports = byRuntime.get(requireRuntimeId(runtimeId))
  if (!ports) throw new RuntimeOfflineError(t('errors.runtime.offline', { label: runtimeLabel(runtimeId) }))
  return ports
}
