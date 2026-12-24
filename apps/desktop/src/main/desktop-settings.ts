import type { AppSettings } from '../shared/ipc-contract'
import {
  RUNTIME_SETTINGS_METHODS,
  splitSettingsPatch,
  type RuntimeSettingsState,
  type RuntimeSettingsUpdate,
} from '../shared/settings-ownership'
import { clientSettings } from './client-settings'
import { callRuntime } from './runtime-link'

let revision: number | undefined

export function noteRuntimeRevision(next: number): void {
  if (revision === undefined || next > revision) revision = next
}

/** Forgets the revision of a runtime this desktop is no longer connected to. */
export function resetRuntimeRevision(): void {
  revision = undefined
}

async function runtimeState(): Promise<RuntimeSettingsState> {
  const state = await callRuntime(RUNTIME_SETTINGS_METHODS.get) as RuntimeSettingsState
  revision = state.revision
  return state
}

/** What the renderer sees as one settings object: this desktop's keys plus the connected runtime's. */
export async function readSettings(): Promise<AppSettings> {
  const { settings } = await runtimeState()
  return { ...settings, ...clientSettings.get() } as AppSettings
}

function isConflict(error: unknown): boolean {
  return error instanceof Error && error.name === 'SettingsConflictError'
}

/**
 * A patch only names the keys the user changed, so re-applying it on top of
 * someone else's newer revision keeps both changes.
 */
export async function writeSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
  const { runtime, client } = splitSettingsPatch(partial)
  if (Object.keys(client).length) clientSettings.set(client)
  if (Object.keys(runtime).length) {
    if (revision === undefined) await runtimeState()
    for (let attempt = 0; ; attempt++) {
      try {
        const next = await callRuntime(RUNTIME_SETTINGS_METHODS.update, [{ patch: runtime, baseRevision: revision } satisfies RuntimeSettingsUpdate]) as RuntimeSettingsState
        revision = next.revision
        break
      } catch (error) {
        if (!isConflict(error) || attempt >= 2) throw error
        await runtimeState()
      }
    }
  }
  return readSettings()
}
