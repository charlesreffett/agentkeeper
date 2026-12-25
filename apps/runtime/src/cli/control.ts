import net from 'node:net'
import path from 'node:path'
import { identifyRuntime, proveRuntime, type RuntimeEndpoint } from '../client'
import type { InstancePaths } from '../instance'
import { readRuntimeLock, type RuntimeLockInfo } from '../lock'
import { attachPeer, type RpcPeer } from '../peer'
import { PROTOCOL_VERSION, RUNTIME_METHODS, type RuntimeStatusInfo, type SubscribeResult } from '../protocol'
import { LOCK_FILE, readTokenFile } from '../socket'
import type { SessionCount } from './upgrade'

/** How `agentkeeperd status` and the other commands introduce themselves; not someone using the runtime. */
export const CLI_CLIENT = 'agentkeeperd-cli'

export function runningRuntime(paths: InstancePaths): RuntimeLockInfo | null {
  return readRuntimeLock(path.join(paths.runtimeDir, LOCK_FILE))
}

/** The token appears a moment after the lock, once a starting runtime is ready to listen. */
async function tokenOfStartingRuntime(paths: InstancePaths, timeoutMs: number): Promise<string | null> {
  const deadline = Date.now() + timeoutMs
  while (runningRuntime(paths)) {
    try { return readTokenFile(paths.runtimeDir) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      if (Date.now() > deadline) throw new Error('the runtime is still starting')
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return null
}

async function connectWhenListening(paths: InstancePaths, timeoutMs: number): Promise<net.Socket | null> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const lock = runningRuntime(paths)
    if (!lock) return null
    const socket = net.connect(lock.socketPath)
    const error = await new Promise<Error | null>((resolve) => {
      socket.once('connect', () => resolve(null))
      socket.once('error', resolve)
    })
    if (!error) return socket
    if (Date.now() > deadline || (error as NodeJS.ErrnoException).code === 'EACCES') throw error
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

/** An authenticated control connection to this account's runtime, or null when none is running. */
export async function openControl(paths: InstancePaths, clientName = CLI_CLIENT, startTimeoutMs = 20_000): Promise<{ peer: RpcPeer; close(): void } | null> {
  const token = await tokenOfStartingRuntime(paths, startTimeoutMs)
  if (!token) return null
  const socket = await connectWhenListening(paths, startTimeoutMs)
  if (!socket) return null
  const peer = attachPeer(socket)
  try {
    const { proof } = await proveRuntime(peer, token)
    await peer.request(RUNTIME_METHODS.hello, { proof, protocol: PROTOCOL_VERSION, client: { name: clientName, capabilities: [] } }, { timeoutMs: 10_000 })
  } catch (error) {
    socket.destroy()
    throw error
  }
  return { peer, close: () => socket.destroy() }
}

/**
 * A connection for `runtime.status` and `runtime.shutdown` only, which a
 * runtime answers whatever protocol it speaks.
 */
export async function openRawControl({ socketPath, token }: RuntimeEndpoint, timeoutMs = 5_000): Promise<{ peer: RpcPeer; close(): void }> {
  const socket = net.connect(socketPath)
  const peer = attachPeer(socket)
  try {
    const { proof } = await identifyRuntime(peer, token, timeoutMs)
    await peer.request(RUNTIME_METHODS.authenticate, { proof }, { timeoutMs })
  } catch (error) {
    socket.destroy()
    throw error
  }
  return { peer, close: () => socket.destroy() }
}

/** From the snapshot every runtime sends a client that is too far behind, so runtimes of any version can answer. */
async function countSessions(peer: RpcPeer): Promise<SessionCount | null> {
  try {
    const result = await peer.request(RUNTIME_METHODS.subscribe, { topics: [], since: Number.MAX_SAFE_INTEGER }, { timeoutMs: 10_000 }) as SubscribeResult<{ sessions?: Array<{ session?: { status?: string } }> }>
    if (result.status !== 'snapshot-required' || !Array.isArray(result.snapshot?.sessions)) return null
    const statuses = result.snapshot.sessions.map((entry) => entry.session?.status)
    return { open: statuses.length, busy: statuses.filter((status) => status !== 'idle').length }
  } catch {
    return null
  }
}

export async function readStatus(paths: InstancePaths): Promise<(RuntimeStatusInfo & { sessions: SessionCount | null }) | null> {
  const control = await openControl(paths)
  if (!control) return null
  try {
    const status = await control.peer.request(RUNTIME_METHODS.status, undefined, { timeoutMs: 10_000 }) as RuntimeStatusInfo
    return { ...status, clients: status.clients.filter((client) => client.name !== CLI_CLIENT), sessions: await countSessions(control.peer) }
  } finally {
    control.close()
  }
}

export function formatStatus(status: RuntimeStatusInfo & { sessions?: SessionCount | null }): string {
  return [
    `owner:     ${status.owner}${status.uid !== null ? ` (uid ${status.uid})` : ''}`,
    `host:      ${status.host}`,
    `profile:   ${status.profile}`,
    `data dir:  ${status.dataDir}`,
    `socket:    ${status.socketPath}`,
    `pid:       ${status.pid}`,
    `version:   ${status.version}`,
    `protocol:  ${status.protocol}`,
    `started:   ${new Date(status.startedAt).toISOString()}`,
    `event seq: ${status.seq}`,
    ...(status.sessions ? [`sessions:  ${status.sessions.open} open, ${status.sessions.busy} working`] : []),
    `clients:   ${status.clients.map((c) => c.name).join(', ') || 'none'}`,
  ].join('\n')
}
