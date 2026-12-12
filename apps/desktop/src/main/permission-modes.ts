import type { HarnessPermissionMode } from '@agentkeeper/core'
import { getHarness, harnessRegistry } from './harness'
import { isOfferedPermissionMode } from '../shared/ipc-contract'

// Discovery can spawn the harness CLI, so resolve once per harness and cache.
const cache = new Map<string, HarnessPermissionMode[]>()
const inflight = new Map<string, Promise<HarnessPermissionMode[]>>()

async function discover(id: string): Promise<HarnessPermissionMode[]> {
  const adapter = getHarness(id)
  if (!adapter.getPermissionModes) return []
  try {
    return await adapter.getPermissionModes()
  } catch (error) {
    console.warn(`[permission-modes] ${id} did not report permission modes:`, error)
    return []
  }
}

export function getPermissionModes(harnessId?: string): Promise<HarnessPermissionMode[]> {
  const id = getHarness(harnessId).id
  const cached = cache.get(id)
  if (cached) return Promise.resolve(cached)
  const existing = inflight.get(id)
  if (existing) return existing
  const promise = discover(id).then((modes) => {
    // A failed probe is not cached, so a fixed install is picked up on next read.
    if (modes.length || !getHarness(id).getPermissionModes) cache.set(id, modes)
    return modes
  }).finally(() => inflight.delete(id))
  inflight.set(id, promise)
  return promise
}

/** The mode to hand the harness. Accepts the harness's own ids (including
 *  ones not offered, so existing sessions keep their mode), ids it has since
 *  renamed (`aliases`), and the generic `plan` request; anything else —
 *  typically a mode chosen on another harness — becomes the default among the
 *  offered modes. Harnesses without modes get none. */
export function resolvePermissionMode(modes: HarnessPermissionMode[], requested: string | null | undefined): string | undefined {
  if (!modes.length) return undefined
  if (requested) {
    const match = modes.find((m) => m.value === requested || m.aliases?.includes(requested))
    if (match) return match.value
    if (requested === 'plan') {
      const plan = modes.find((m) => m.plan)
      if (plan) return plan.value
    }
  }
  const offered = modes.filter(isOfferedPermissionMode)
  const fallback = offered.find((m) => m.isDefault) ?? offered.find((m) => !m.plan) ?? offered[0]
  return fallback?.value
}

export async function permissionModeFor(harnessId: string | undefined, requested: string | null | undefined): Promise<string | undefined> {
  return resolvePermissionMode(await getPermissionModes(harnessId), requested)
}

export function warmPermissionModes(): void {
  for (const adapter of harnessRegistry.list()) void getPermissionModes(adapter.id)
}

export function invalidatePermissionModes(harnessId: string): void {
  cache.delete(harnessId)
}
