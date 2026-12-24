import net from 'node:net'
import path from 'node:path'
import { proveRuntime } from '../client'
import type { InstancePaths } from '../instance'
import { readRuntimeLock, type RuntimeLockInfo } from '../lock'
import { attachPeer, type RpcPeer } from '../peer'
import { PROTOCOL_VERSION, RUNTIME_METHODS, type RuntimeStatusInfo } from '../protocol'
import { LOCK_FILE, readTokenFile } from '../socket'

export function runningRuntime(paths: InstancePaths): RuntimeLockInfo | null {
  return readRuntimeLock(path.join(paths.runtimeDir, LOCK_FILE))
}

/** An authenticated control connection to this account's runtime, or null when none is running. */
export async function openControl(paths: InstancePaths, clientName = 'agentkeeperd-cli'): Promise<{ peer: RpcPeer; close(): void } | null> {
  const lock = runningRuntime(paths)
  if (!lock) return null
  const socket = net.connect(lock.socketPath)
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve())
    socket.once('error', reject)
  })
  const peer = attachPeer(socket)
  const { proof } = await proveRuntime(peer, readTokenFile(paths.runtimeDir))
  await peer.request(RUNTIME_METHODS.hello, { proof, protocol: PROTOCOL_VERSION, client: { name: clientName, capabilities: [] } }, { timeoutMs: 10_000 })
  return { peer, close: () => socket.destroy() }
}

export async function readStatus(paths: InstancePaths): Promise<RuntimeStatusInfo | null> {
  const control = await openControl(paths)
  if (!control) return null
  try {
    return await control.peer.request(RUNTIME_METHODS.status, undefined, { timeoutMs: 10_000 }) as RuntimeStatusInfo
  } finally {
    control.close()
  }
}

export function formatStatus(status: RuntimeStatusInfo): string {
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
    `clients:   ${status.clients.map((c) => c.name).join(', ') || 'none'}`,
  ].join('\n')
}
