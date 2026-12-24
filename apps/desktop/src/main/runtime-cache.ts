import fs from 'node:fs'
import path from 'node:path'
import type { RuntimeId } from '../shared/runtime-identity'
import type { RUNTIME_CHANNEL_KEYS } from '../shared/runtime-protocol'
import { writeFileAtomic } from './atomic-file'
import { runtimePaths } from './runtime/environment'

type RuntimeChannelKey = (typeof RUNTIME_CHANNEL_KEYS)[number]

/**
 * Lists kept on disk per server, so its sessions and projects still show,
 * read-only, when the app starts while the server is unreachable.
 */
const CACHED: ReadonlySet<RuntimeChannelKey> = new Set<RuntimeChannelKey>([
  'projectsList', 'sessionsListPersisted', 'sessionsListTrackedSdkIds', 'sessionsGetByLocalId', 'sessionsGetAgents', 'approvalsList',
])
const MAX_ENTRIES = 500
const SAVE_DELAY_MS = 1_000

const memory = new Map<RuntimeId, Map<string, unknown>>()
const timers = new Map<RuntimeId, ReturnType<typeof setTimeout>>()

export function isCached(key: RuntimeChannelKey): boolean {
  return CACHED.has(key)
}

function fileFor(runtimeId: RuntimeId): string {
  return path.join(runtimePaths().userData, 'runtime-cache', `${runtimeId}.json`)
}

function entries(runtimeId: RuntimeId): Map<string, unknown> {
  let known = memory.get(runtimeId)
  if (!known) {
    try {
      known = new Map(JSON.parse(fs.readFileSync(fileFor(runtimeId), 'utf8')) as Array<[string, unknown]>)
    } catch {
      known = new Map()
    }
    memory.set(runtimeId, known)
  }
  return known
}

const entryKey = (key: string, args: readonly unknown[]): string => `${key} ${JSON.stringify(args)}`

/** `args` and `result` are what the runtime saw and returned, without prefixes. */
export function remember(runtimeId: RuntimeId, key: RuntimeChannelKey, args: readonly unknown[], result: unknown): void {
  const known = entries(runtimeId)
  const id = entryKey(key, args)
  known.delete(id)
  known.set(id, result)
  while (known.size > MAX_ENTRIES) known.delete(known.keys().next().value!)
  if (!timers.has(runtimeId)) timers.set(runtimeId, setTimeout(() => flush(runtimeId), SAVE_DELAY_MS))
}

export function lastKnown(runtimeId: RuntimeId, key: RuntimeChannelKey, args: readonly unknown[]): { result: unknown } | null {
  const known = entries(runtimeId)
  const id = entryKey(key, args)
  return known.has(id) ? { result: known.get(id) } : null
}

function flush(runtimeId: RuntimeId): void {
  clearTimeout(timers.get(runtimeId))
  timers.delete(runtimeId)
  try {
    const file = fileFor(runtimeId)
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    writeFileAtomic(file, JSON.stringify([...entries(runtimeId)]))
  } catch (error) {
    console.warn(`[runtime-cache] saving ${runtimeId} failed:`, error)
  }
}

export function flushRuntimeCaches(): void {
  for (const runtimeId of [...timers.keys()]) flush(runtimeId)
}

export function forgetRuntimeCache(runtimeId: RuntimeId): void {
  clearTimeout(timers.get(runtimeId))
  timers.delete(runtimeId)
  memory.delete(runtimeId)
  fs.rmSync(fileFor(runtimeId), { force: true })
}
