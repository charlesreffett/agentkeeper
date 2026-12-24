import { getRawSqlite } from './db/index'

export interface PluginRegistryRow {
  id: string
  name: string
  version: string
  enabled: number
  manifest: string
  source: string
  installed_at: number
  dev_path: string | null
  granted_authority: string
  action_required: number
}

type RegistryColumn = Exclude<keyof PluginRegistryRow, 'id'>
export type PluginRegistryPatch = Partial<Pick<PluginRegistryRow, RegistryColumn>>
export type PluginRegistryFilter = Partial<Pick<PluginRegistryRow, 'enabled' | 'action_required' | 'source'>>

const COLUMNS: readonly RegistryColumn[] = ['name', 'version', 'enabled', 'manifest', 'source', 'installed_at', 'dev_path', 'granted_authority', 'action_required']
const FILTER_COLUMNS: readonly (keyof PluginRegistryFilter)[] = ['enabled', 'action_required', 'source']

function where(filter: PluginRegistryFilter): { clause: string; values: unknown[] } {
  const keys = FILTER_COLUMNS.filter((key) => filter[key] !== undefined)
  return { clause: keys.length ? ` WHERE ${keys.map((key) => `${key} = ?`).join(' AND ')}` : '', values: keys.map((key) => filter[key]) } // i18n-ignore: SQL
}

function assignments(patch: PluginRegistryPatch): { clause: string; values: unknown[] } {
  const keys = COLUMNS.filter((key) => patch[key] !== undefined)
  if (!keys.length) throw new Error('Empty plugin registry update') // i18n-ignore: programming error
  return { clause: keys.map((key) => `${key} = ?`).join(', '), values: keys.map((key) => patch[key]) }
}

export function registryGet(id: string): PluginRegistryRow | undefined {
  return getRawSqlite().prepare('SELECT * FROM plugin_registry WHERE id = ?').get(id) as PluginRegistryRow | undefined
}

export function registryList(filter: PluginRegistryFilter = {}): PluginRegistryRow[] {
  const { clause, values } = where(filter)
  return getRawSqlite().prepare(`SELECT * FROM plugin_registry${clause}`).all(...values) as PluginRegistryRow[]
}

export function registryInsert(row: PluginRegistryRow): void {
  getRawSqlite().prepare(`
    INSERT INTO plugin_registry (id, name, version, enabled, manifest, source, installed_at, dev_path, granted_authority, action_required)
    VALUES (@id, @name, @version, @enabled, @manifest, @source, @installed_at, @dev_path, @granted_authority, @action_required)
  `).run(row)
}

export function registryUpdate(id: string, patch: PluginRegistryPatch): void {
  const { clause, values } = assignments(patch)
  getRawSqlite().prepare(`UPDATE plugin_registry SET ${clause} WHERE id = ?`).run(...values, id)
}

export function registryUpdateWhere(filter: PluginRegistryFilter, patch: PluginRegistryPatch): void {
  const set = assignments(patch)
  const match = where(filter)
  getRawSqlite().prepare(`UPDATE plugin_registry SET ${set.clause}${match.clause}`).run(...set.values, ...match.values)
}

export function registryDelete(id: string): void {
  getRawSqlite().prepare('DELETE FROM plugin_registry WHERE id = ?').run(id)
}

/** Unpacked plugins are reviewed per launch, so their rows go at shutdown. */
export function clearDevPluginRegistry(): void {
  try {
    const db = getRawSqlite()
    const tableExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'plugin_registry'").get()
    if (tableExists) db.prepare("DELETE FROM plugin_registry WHERE source = 'dev'").run()
  } catch (err) {
    // Shutdown cleanup is best-effort and must not mask an earlier startup error.
    console.warn('[plugin-dev] failed to clear registry during shutdown:', err)
  }
}

export function pruneLegacyBundledPlugins(): void {
  getRawSqlite().prepare(`
    DELETE FROM plugin_registry
    WHERE source = 'bundled'
      AND id IN ('agentkeeper-github', 'agentkeeper-jira', 'github', 'jira', 'agentkeeper-test')
  `).run()
}

/** Values are stored as JSON text, as the plugin wrote them. */
export function storageGet(pluginId: string, key: string): string | undefined {
  const row = getRawSqlite().prepare('SELECT value FROM plugin_storage WHERE plugin_id = ? AND key = ?').get(pluginId, key) as { value: string } | undefined
  return row?.value
}

export function storageSet(pluginId: string, key: string, value: string): void {
  getRawSqlite().prepare('INSERT OR REPLACE INTO plugin_storage (plugin_id, key, value) VALUES (?, ?, ?)').run(pluginId, key, value)
}

export function storageSetMany(pluginId: string, entries: Array<[string, string]>): void {
  const db = getRawSqlite()
  const statement = db.prepare('INSERT OR REPLACE INTO plugin_storage (plugin_id, key, value) VALUES (?, ?, ?)')
  db.transaction(() => { for (const [key, value] of entries) statement.run(pluginId, key, value) })()
}

export function storageDelete(pluginId: string, key: string): void {
  getRawSqlite().prepare('DELETE FROM plugin_storage WHERE plugin_id = ? AND key = ?').run(pluginId, key)
}

export function storageKeys(pluginId: string, limit = -1): string[] {
  const rows = getRawSqlite().prepare('SELECT key FROM plugin_storage WHERE plugin_id = ? LIMIT ?').all(pluginId, limit) as { key: string }[]
  return rows.map((row) => row.key)
}

export function storageEntries(pluginId: string): Array<{ key: string; value: string }> {
  return getRawSqlite().prepare('SELECT key, value FROM plugin_storage WHERE plugin_id = ?').all(pluginId) as Array<{ key: string; value: string }>
}

export function storageClear(pluginId: string): void {
  getRawSqlite().prepare('DELETE FROM plugin_storage WHERE plugin_id = ?').run(pluginId)
}
