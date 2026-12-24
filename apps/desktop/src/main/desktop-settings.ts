import type { RuntimeId } from '../shared/runtime-identity'
import {
  pickSettings,
  RUNTIME_SETTING_KEYS,
  RUNTIME_SETTINGS_METHODS,
  type RuntimeSettings,
  type RuntimeSettingsState,
  type RuntimeSettingsUpdate,
} from '../shared/settings-ownership'
import { callRuntime } from './runtime-link'

// Revisions are counted by each runtime on its own.
const revisions = new Map<RuntimeId, number>()

export function noteRuntimeRevision(runtimeId: RuntimeId, next: number): void {
  if (next > (revisions.get(runtimeId) ?? -1)) revisions.set(runtimeId, next)
}

/** Forgets the revision of a runtime this desktop is no longer connected to. */
export function resetRuntimeRevision(runtimeId: RuntimeId): void {
  revisions.delete(runtimeId)
}

async function runtimeState(runtimeId: RuntimeId): Promise<RuntimeSettingsState> {
  const state = await callRuntime(runtimeId, RUNTIME_SETTINGS_METHODS.get) as RuntimeSettingsState
  revisions.set(runtimeId, state.revision)
  return state
}

export async function readRuntimeSettings(runtimeId: RuntimeId): Promise<RuntimeSettings> {
  return (await runtimeState(runtimeId)).settings
}

function isConflict(error: unknown): boolean {
  return error instanceof Error && error.name === 'SettingsConflictError'
}

/**
 * A patch only names the keys the user changed, so re-applying it on top of
 * someone else's newer revision keeps both changes.
 */
export async function writeRuntimeSettings(runtimeId: RuntimeId, partial: Partial<RuntimeSettings>): Promise<RuntimeSettings> {
  const patch = pickSettings(partial, RUNTIME_SETTING_KEYS)
  if (!Object.keys(patch).length) return readRuntimeSettings(runtimeId)
  if (!revisions.has(runtimeId)) await runtimeState(runtimeId)
  for (let attempt = 0; ; attempt++) {
    try {
      const update: RuntimeSettingsUpdate = { patch, baseRevision: revisions.get(runtimeId)! }
      const next = await callRuntime(runtimeId, RUNTIME_SETTINGS_METHODS.update, [update]) as RuntimeSettingsState
      revisions.set(runtimeId, next.revision)
      return next.settings
    } catch (error) {
      if (!isConflict(error) || attempt >= 2) throw error
      await runtimeState(runtimeId)
    }
  }
}
