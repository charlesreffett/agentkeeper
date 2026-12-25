import fs from 'node:fs'
import path from 'node:path'
import { writeFileAtomic } from './atomic-file'
import type { PluginRegistryRow, PluginStore } from './plugin-store-types'

function readJson<T>(file: string, fallback: T): T {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw error
  }
  return JSON.parse(text) as T
}

/**
 * Registry and storage for the plugins this desktop runs itself. They belong
 * to this machine whichever runtime it is connected to, and only the runtime
 * opens the database, so they are plain files.
 */
export function filePluginStore(directory: string): PluginStore {
  const registryFile = path.join(directory, 'registry.json')
  const storageFile = (pluginId: string) => path.join(directory, 'storage', `${pluginId}.json`)

  const rows = () => readJson<PluginRegistryRow[]>(registryFile, [])
  const saveRows = (next: PluginRegistryRow[]) => writeFileAtomic(registryFile, JSON.stringify(next, null, 2))
  const storage = (pluginId: string) => new Map(Object.entries(readJson<Record<string, string>>(storageFile(pluginId), {})))
  const saveStorage = (pluginId: string, values: Map<string, string>) => writeFileAtomic(storageFile(pluginId), JSON.stringify(Object.fromEntries(values)))

  return {
    registryGet: (id) => rows().find((row) => row.id === id),
    registryList: (filter = {}) => rows().filter((row) => Object.entries(filter).every(([key, value]) => value === undefined || row[key as keyof PluginRegistryRow] === value)),
    registryInsert(row) {
      const current = rows()
      if (current.some((existing) => existing.id === row.id)) throw new Error(`Plugin ${row.id} is already registered`) // i18n-ignore: programming error
      saveRows([...current, row])
    },
    registryUpdate: (id, patch) => saveRows(rows().map((row) => row.id === id ? { ...row, ...patch } : row)),
    registryDelete: (id) => saveRows(rows().filter((row) => row.id !== id)),
    clearDevPluginRegistry() {
      const current = rows()
      const kept = current.filter((row) => row.source !== 'dev')
      if (kept.length !== current.length) saveRows(kept)
    },
    storageGet: (pluginId, key) => storage(pluginId).get(key),
    storageSet: (pluginId, key, value) => saveStorage(pluginId, storage(pluginId).set(key, value)),
    storageSetMany(pluginId, entries) {
      const values = storage(pluginId)
      for (const [key, value] of entries) values.set(key, value)
      saveStorage(pluginId, values)
    },
    storageDelete(pluginId, key) {
      const values = storage(pluginId)
      if (values.delete(key)) saveStorage(pluginId, values)
    },
    storageKeys: (pluginId, limit = -1) => [...storage(pluginId).keys()].slice(0, limit < 0 ? undefined : limit),
    storageEntries: (pluginId) => [...storage(pluginId)].map(([key, value]) => ({ key, value })),
    storageClear: (pluginId) => fs.rmSync(storageFile(pluginId), { force: true }),
  }
}
