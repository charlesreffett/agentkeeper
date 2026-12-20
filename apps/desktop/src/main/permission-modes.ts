import type { HarnessPermissionMode } from '@agentkeeper/core'
import { getHarness, harnessRegistry } from './harness'
import { resolvePermissionMode } from '../shared/permission-mode'
export { resolvePermissionMode } from '../shared/permission-mode'

// Discovery can spawn the harness CLI, so resolve once per harness and cache.
const cache = new Map<string, HarnessPermissionMode[]>()
const inflight = new Map<string, Promise<HarnessPermissionMode[]>>()
// Discovery strips requiresApproval once the broker can answer; AgentKeeper's
// own tools still need to know which modes ask.
const asking = new Map<string, Set<string>>()

async function discover(id: string): Promise<HarnessPermissionMode[]> {
  const adapter = getHarness(id)
  if (!adapter.getPermissionModes) return []
  try {
    const modes = await adapter.getPermissionModes()
    asking.set(id, new Set(modes.filter((m) => m.requiresApproval).flatMap((m) => [m.value, ...(m.aliases ?? [])])))
    // The flag only means "needs someone to answer prompts"; with the approval
    // broker wired in, those modes are safe to offer.
    return adapter.capabilities.approvals
      ? modes.map(({ requiresApproval: _answered, ...mode }) => mode)
      : modes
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

export async function permissionModeFor(harnessId: string | undefined, requested: string | null | undefined): Promise<string | undefined> {
  return resolvePermissionMode(await getPermissionModes(harnessId), requested)
}

export function warmPermissionModes(): void {
  for (const adapter of harnessRegistry.list()) void getPermissionModes(adapter.id)
}

export function invalidatePermissionModes(harnessId: string): void {
  cache.delete(harnessId)
  asking.delete(harnessId)
}

/** Whether a session in this mode expects actions to be approved first.
 *  Fails closed: a mode the harness never reported is treated as asking. */
export async function modeRequiresApproval(harnessId: string | undefined, requested: string | null | undefined): Promise<boolean> {
  const known = await getPermissionModes(harnessId)
  // No stored mode means the session runs in the harness default.
  const mode = requested ?? resolvePermissionMode(known, null)
  if (!mode) return false
  if (!known.some((m) => m.value === mode || m.aliases?.includes(mode))) return true
  return asking.get(getHarness(harnessId).id)?.has(mode) ?? false
}

/** Defaults are the app's full-access modes; other modes cannot be translated
 * safely between providers, even when a sandbox never asks for approval. */
export async function unrestrictedDelegation(harnessId: string | undefined, requested: string | null | undefined): Promise<boolean> {
  const modes = await getPermissionModes(harnessId)
  const resolved = resolvePermissionMode(modes, requested)
  if (requested && !modes.some(mode => mode.value === requested || mode.aliases?.includes(requested))) return false
  const mode = modes.find(mode => mode.value === resolved)
  return !!mode?.isDefault && !mode.plan && !(await modeRequiresApproval(harnessId, resolved))
}
