import fs from 'node:fs'
import path from 'node:path'
import type { AppSettings } from '../shared/ipc-contract'
import {
  pickSettings,
  RUNTIME_SETTING_KEYS,
  type RuntimeSettings,
  type RuntimeSettingsState,
} from '../shared/settings-ownership'
import { writeFileAtomic } from './atomic-file'
import { emit } from './runtime/events'
import { runtimeInfo, runtimePaths } from './runtime/environment'
import { DEFAULTS, normalizeSettings } from './settings-normalize'

export { DEFAULTS as SETTINGS_DEFAULTS } from './settings-normalize'

const REVISION_KEY = '$revision'

export class SettingsConflictError extends Error {
  override name = 'SettingsConflictError'
  readonly status = 409
  constructor(readonly revision: number) {
    super(`Settings are at revision ${revision}; reload them and apply the change again`) // i18n-ignore: protocol error, retried by the client
  }
}

// Unconfigured only in tests that never set up paths; those read defaults.
function packaged(): boolean {
  try { return runtimeInfo().packaged } catch { return false }
}

function filePath(): string {
  return path.join(runtimePaths().userData, 'settings.json')
}

interface Stored { revision: number; values: Partial<AppSettings> }

function load(): Stored {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath(), 'utf8')) as Record<string, unknown>
    const revision = Number.isInteger(parsed[REVISION_KEY]) ? parsed[REVISION_KEY] as number : 0
    return { revision, values: parsed as Partial<AppSettings> }
  } catch {
    return { revision: 0, values: {} }
  }
}

function runtimeView(values: Partial<AppSettings>): RuntimeSettings {
  return pickSettings(normalizeSettings(values, packaged()), RUNTIME_SETTING_KEYS) as RuntimeSettings
}

// A phone secret from before tokens existed stays out of everything a client
// can read until startup moves it into the token store.
function clientView(settings: RuntimeSettings): RuntimeSettings {
  const { secretKey: _secret, ...mobileServer } = settings.mobileServer ?? {}
  return { ...settings, ...(settings.mobileServer ? { mobileServer: mobileServer as RuntimeSettings['mobileServer'] } : {}) }
}

/**
 * Runtime-owned settings. Only the runtime process writes this file; clients
 * change it through `settings.update`. Client-owned keys an older version
 * left here are dropped on the next write (the desktop migrated them).
 */
export const settingsStore = {
  /** Client-owned keys read as their defaults: the runtime never decides theme or locale. */
  get(): AppSettings {
    return { ...DEFAULTS, ...runtimeView(load().values) }
  },
  state(): RuntimeSettingsState {
    const stored = load()
    return { revision: stored.revision, settings: clientView(runtimeView(stored.values)) }
  },
  update(patch: Partial<AppSettings>, baseRevision?: number): RuntimeSettingsState {
    const stored = load()
    if (baseRevision !== undefined && baseRevision !== stored.revision) throw new SettingsConflictError(stored.revision)
    const changes = pickSettings(patch, RUNTIME_SETTING_KEYS)
    const next = runtimeView({ ...runtimeView(stored.values), ...changes })
    const revision = stored.revision + 1
    writeFileAtomic(filePath(), JSON.stringify({ [REVISION_KEY]: revision, ...next }, null, 2))
    const settings = clientView(next)
    emit('settings.changed', { revision, settings, keys: Object.keys(changes) })
    return { revision, settings }
  },
  set(partial: Partial<AppSettings>): AppSettings {
    this.update(partial)
    return this.get()
  },
}
