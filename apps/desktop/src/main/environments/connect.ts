import type * as EnvironmentService from './index'
import { callRuntime, runtimeModule } from '../runtime-link'
import { ENVIRONMENT } from '../runtime-routes'
import { addPrefix } from '../runtime-shapes'
import { t } from '../translate'
import { runtimePaths } from '../runtime/environment'
import type { RuntimeConnections } from '../runtime-connections'
import type { CreateEnvironmentInput, EnvironmentInfo } from '../../shared/environments'
import { IPC_CHANNELS, type RuntimeInfo, type SshConnectionInput } from '../../shared/ipc-contract'
import { parseRef, runtimeRef, type RuntimeId, type RuntimeRef } from '../../shared/runtime-identity'
import { environmentConnection } from './connection'
import { ensureLoginKey, environmentsDir, pinHostKey, pinnedHostKey } from './ssh'

// Desktop side. The environment authorizes this computer's own key at
// creation, and this computer keeps its own pin, so it connects directly even
// when the runtime that manages the environment is on another machine.
type Service = typeof EnvironmentService & { used(): void }
const service = (runtimeId: RuntimeId) => runtimeModule<Service>('environmentService', runtimeId)

export async function createEnvironment(input: CreateEnvironmentInput): Promise<EnvironmentInfo> {
  const { runtimeId, raw: projectPath } = parseRef(input.projectPath)
  const created = await service(runtimeId).create({ ...input, projectPath }, [ensureLoginKey(environmentsDir(runtimePaths().userData))])
  return addPrefix(ENVIRONMENT, created, runtimeId) as EnvironmentInfo
}

/** Pins the environment's host key here and returns it as an SSH connection. */
export async function prepareEnvironmentConnection(ref: RuntimeRef): Promise<SshConnectionInput> {
  const { runtimeId, raw: id } = parseRef(ref)
  const target = await service(runtimeId).connectionTarget(id)
  if (target.id !== id) throw new Error(`Asked for ${id}, got ${target.id}`) // i18n-ignore: protocol error
  const root = environmentsDir(runtimePaths().userData)
  const pinned = pinnedHostKey(root, id)
  if (pinned && pinned !== target.ssh.hostKey) throw new Error(t('environments.errors.hostKeyChanged'))
  if (!pinned) pinHostKey(root, id, target.ssh.hostKey)
  return environmentConnection(target, runtimeId)
}

type Connections = Pick<RuntimeConnections, 'list' | 'setEnabled' | 'reconnect' | 'remove' | 'connectEnvironment' | 'stateOf' | 'pause'>

/** Environments being opened: their connection keeps its place while the machine starts. */
const opening = new Set<RuntimeRef>()

/** Someone opens an environment. This is the only thing that resumes a suspended one. */
export async function connectEnvironment(runtimes: Connections, ref: RuntimeRef): Promise<RuntimeInfo> {
  const { runtimeId, raw: id } = parseRef(ref)
  opening.add(ref)
  try {
    const known = await callRuntime(runtimeId, IPC_CHANNELS.environmentsList) as EnvironmentInfo[]
    if (known.some((environment) => environment.id === id && environment.state === 'suspended' && !environment.operation)) {
      await callRuntime(runtimeId, IPC_CHANNELS.environmentsResume, [id])
    }
    return await runtimes.connectEnvironment(await prepareEnvironmentConnection(ref))
  } finally {
    opening.delete(ref)
  }
}

/** Only environments care, and an older runtime there has no such method. */
export async function reportUse(runtimes: Connections, runtimeId: RuntimeId): Promise<void> {
  const runtime = runtimes.list().find(({ id }) => id === runtimeId)
  if (runtime?.state === 'connected' && runtime.connection?.environment) await service(runtimeId).used().catch(() => {})
}

/** The environment behind a connection, when its manager can be asked: it may be suspended, or have a new address. */
function managedEnvironment(runtimes: Connections, runtimeId: RuntimeId): RuntimeRef | null {
  const environment = runtimes.list().find(({ id }) => id === runtimeId)?.connection?.environment
  return environment && runtimes.stateOf(environment.managedBy) === 'connected' ? runtimeRef(environment.managedBy, environment.id) : null
}

export async function setRuntimeEnabled(runtimes: Connections, runtimeId: RuntimeId, enabled: boolean): Promise<RuntimeInfo> {
  const environment = enabled ? managedEnvironment(runtimes, runtimeId) : null
  return environment ? connectEnvironment(runtimes, environment) : runtimes.setEnabled(runtimeId, enabled)
}

export async function retryRuntime(runtimes: Connections, runtimeId: RuntimeId): Promise<void> {
  const environment = managedEnvironment(runtimes, runtimeId)
  if (environment) await connectEnvironment(runtimes, environment)
  else await runtimes.reconnect(runtimeId)
}

/** `lastCheck` is cleared when a suspend or destroy starts, so this never relies on an older answer. */
const isUp = ({ state, lastCheck }: EnvironmentInfo) => state === 'ready' || (state === 'failed' && lastCheck?.state === 'running')

/**
 * Closes connections to environments that are going away, which would
 * otherwise be dialed forever, brings them back when the machine stayed up
 * after all, and forgets the destroyed ones. A missing record proves nothing
 * about the machine, so that connection stays saved.
 */
export function syncEnvironments(runtimes: Connections, managedBy: RuntimeId, environments: EnvironmentInfo[]): void {
  const failed = (error: unknown) => console.error('[environments] updating a connection failed:', error)
  const byId = new Map(environments.map((environment) => [environment.id, environment]))
  for (const { id, connection } of runtimes.list()) {
    if (connection?.environment?.managedBy !== managedBy) continue
    const { enabled, paused } = connection
    const environment = byId.get(connection.environment.id)
    if (!environment) {
      if (enabled || paused) void runtimes.setEnabled(id, false).catch(failed)
    } else if (environment.state === 'destroyed') {
      void runtimes.remove(id).catch(failed)
    } else if (environment.operation === 'suspend' || environment.operation === 'destroy') {
      if (enabled) void runtimes.pause(id, 'stopping').catch(failed)
    } else if (environment.state === 'suspended') {
      if (enabled || paused === 'stopping') void runtimes.pause(id, 'suspended').catch(failed)
    } else if (paused && !environment.operation && isUp(environment) && !opening.has(runtimeRef(managedBy, environment.id))) {
      // Resumed by someone else: it is no longer suspended, but nobody opened it here.
      void runtimes.setEnabled(id, paused === 'stopping').catch(failed)
    }
  }
}

/** Catches up on what happened to environments while their manager was not connected. */
export async function refreshEnvironments(runtimes: Connections, managedBy: RuntimeId): Promise<void> {
  if (!runtimes.list().some(({ connection }) => connection?.environment?.managedBy === managedBy)) return
  syncEnvironments(runtimes, managedBy, await callRuntime(managedBy, IPC_CHANNELS.environmentsList) as EnvironmentInfo[])
}
