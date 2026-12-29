import fs from 'node:fs'
import path from 'node:path'
import type { AppSettings } from '../shared/ipc-contract'
import { CLIENT_SETTING_KEYS, pickSettings, type ClientSettings } from '../shared/settings-ownership'
import { writeFileAtomic } from './atomic-file'
import { runtimeInfo, runtimePaths } from './runtime/environment'
import { normalizeSettings, themesForDisk } from './settings-normalize'

const FILE = 'client-settings.json'
const LEGACY_FILE = 'settings.json'

// Unconfigured only in tests that never set up paths; those read defaults.
function packaged(): boolean {
  try { return runtimeInfo().packaged } catch { return false }
}

function filePath(): string {
  return path.join(runtimePaths().userData, FILE)
}

function readJson(file: string): Partial<AppSettings> | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<AppSettings>
  } catch {
    return null
  }
}

function view(values: Partial<AppSettings>): ClientSettings {
  return pickSettings(normalizeSettings(values, packaged()), CLIENT_SETTING_KEYS) as ClientSettings
}

function write(settings: ClientSettings): void {
  writeFileAtomic(filePath(), JSON.stringify({ ...settings, themes: themesForDisk(settings.themes) }, null, 2))
}

/**
 * Before the split one settings.json held both kinds of keys. The first
 * start after it copies the client keys out; the runtime drops them from
 * its file on its next write.
 */
export function migrateClientSettings(): boolean {
  if (fs.existsSync(filePath())) return false
  const legacy = readJson(path.join(runtimePaths().userData, LEGACY_FILE))
  if (!legacy) return false
  write(view(legacy))
  return true
}

let cachedShortcuts: ClientSettings['shortcuts'] | undefined
let listeners: Array<(settings: ClientSettings, changed: Partial<ClientSettings>) => void> = []

/** Settings that belong to this desktop, whichever runtime it is connected to. */
export const clientSettings = {
  // Native key events must not read and normalize the settings file on each press.
  shortcuts() {
    return cachedShortcuts ??= this.get().shortcuts
  },
  get(): ClientSettings {
    return view(readJson(filePath()) ?? {})
  },
  set(partial: Partial<AppSettings>): ClientSettings {
    const changes = pickSettings(partial, CLIENT_SETTING_KEYS)
    const next = view({ ...this.get(), ...changes })
    write(next)
    cachedShortcuts = next.shortcuts
    for (const listener of listeners) listener(next, changes)
    return next
  },
  setPluginDeveloperMode(enabled: boolean): ClientSettings {
    return this.set({ pluginDeveloperMode: enabled === true })
  },
  onChanged(listener: (settings: ClientSettings, changed: Partial<ClientSettings>) => void): () => void {
    listeners.push(listener)
    return () => { listeners = listeners.filter((entry) => entry !== listener) }
  },
  reset(): void {
    fs.rmSync(filePath(), { force: true })
    cachedShortcuts = undefined
    for (const listener of listeners) listener(this.get(), { shortcuts: {} })
  },
}
