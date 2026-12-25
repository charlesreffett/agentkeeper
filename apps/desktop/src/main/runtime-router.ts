import { IPC_CHANNELS, type RuntimeInfoState } from '../shared/ipc-contract'
import { isRuntimeId, LOCAL_RUNTIME_ID, RuntimeRefError, type RuntimeId } from '../shared/runtime-identity'
import type { RUNTIME_CHANNEL_KEYS } from '../shared/runtime-protocol'
import type { RuntimeEvent } from './runtime/events'
import { isCached, lastKnown, remember } from './runtime-cache'
import { callRuntime } from './runtime-link'
import { RUNTIME_EVENT_SHAPES, RUNTIME_ROUTES } from './runtime-routes'
import { addPrefix, removePrefixes, type Shape } from './runtime-shapes'
import { t } from './translate'

type RuntimeChannelKey = (typeof RUNTIME_CHANNEL_KEYS)[number]

export class RuntimeOfflineError extends Error {
  override name = 'RuntimeOfflineError'
}

/** What the router needs to know about connections; implemented by RuntimeConnections. */
export interface RuntimeDirectory {
  stateOf(runtimeId: RuntimeId): RuntimeInfoState | null
  labelOf(runtimeId: RuntimeId): string
  connectedIds(): RuntimeId[]
}

let directory: RuntimeDirectory | null = null

export function setRuntimeDirectory(next: RuntimeDirectory | null): void {
  directory = next
}

export function requireRuntimeId(value: unknown): RuntimeId {
  if (!isRuntimeId(value) || !directory?.stateOf(value)) throw new RuntimeOfflineError(t('errors.runtime.unknown'))
  return value
}

export function runtimeState(runtimeId: RuntimeId): RuntimeInfoState | null {
  return directory?.stateOf(runtimeId) ?? null
}

export function runtimeLabel(runtimeId: RuntimeId): string {
  return directory?.labelOf(runtimeId) ?? runtimeId
}

export function connectedRuntimes(): RuntimeId[] {
  return directory?.connectedIds() ?? []
}

/** Which runtime a renderer call belongs to, and its arguments as that runtime expects them. */
export function resolveRuntimeCall(key: RuntimeChannelKey, args: readonly unknown[]): { runtimeId: RuntimeId; args: unknown[] } {
  const route = RUNTIME_ROUTES[key]
  if (!route.explicit) return removePrefixes(route.args, args)
  const [runtimeId, ...rest] = args
  if (!isRuntimeId(runtimeId)) throw new RuntimeRefError(`${key} needs a runtime id`) // i18n-ignore: programming error
  return removePrefixes(route.args, rest, runtimeId)
}

/**
 * Sends a renderer call to the runtime its refs name. A server that is not
 * connected answers from its last known lists and refuses everything else at
 * once; nothing is ever sent to another runtime instead.
 */
export async function routeRuntimeCall(key: RuntimeChannelKey, rendererArgs: readonly unknown[]): Promise<unknown> {
  const { runtimeId, args } = resolveRuntimeCall(key, rendererArgs)
  const decode = (result: unknown) => addPrefix(RUNTIME_ROUTES[key].result as Shape<unknown>, result, runtimeId)
  const state = directory?.stateOf(runtimeId) ?? null
  if (state === null) throw new RuntimeOfflineError(t('errors.runtime.unknown'))
  const keepsLists = runtimeId !== LOCAL_RUNTIME_ID && isCached(key)
  if (runtimeId !== LOCAL_RUNTIME_ID && state !== 'connected') {
    const known = keepsLists ? lastKnown(runtimeId, key, args) : null
    if (known) return decode(known.result)
    if (state !== 'connecting') throw new RuntimeOfflineError(t('errors.runtime.offline', { label: directory!.labelOf(runtimeId) }))
  }
  const result = await callRuntime(runtimeId, IPC_CHANNELS[key], args)
  if (keepsLists) remember(runtimeId, key, args, result)
  return decode(result)
}

/** The event as the renderer sees it: the same topic, with refs in the payload. */
export function qualifyEvent(event: RuntimeEvent, runtimeId: RuntimeId): RuntimeEvent {
  const shape = RUNTIME_EVENT_SHAPES[event.topic] as Shape<unknown>
  return { ...event, payload: addPrefix(shape, event.payload, runtimeId) } as RuntimeEvent
}
