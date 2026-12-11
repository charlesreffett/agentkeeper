import type Database from 'better-sqlite3'

const TRACKING_TABLES = new Set(['app_schema', 'app_migrations', '__drizzle_migrations'])

function identifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`
}

/**
 * Returns a deterministic description of the application schema. The
 * migration journal is deliberately excluded so a directly bootstrapped
 * database can be compared with one upgraded from a released build.
 */
export function applicationSchemaFingerprint(db: Database.Database): string {
  const tables = (db.prepare(`
    SELECT name, wr AS withoutRowid, strict
    FROM pragma_table_list
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `).all() as Array<{ name: string; withoutRowid: number; strict: number }>)
    .filter(({ name }) => !TRACKING_TABLES.has(name))
    .map(({ name, withoutRowid, strict }) => {
      const columns = db.prepare(`PRAGMA table_xinfo(${identifier(name)})`).all()
      const foreignKeys = db.prepare(`PRAGMA foreign_key_list(${identifier(name)})`).all()
      const indexes = (db.prepare(`PRAGMA index_list(${identifier(name)})`).all() as Array<{
        name: string
        unique: number
        origin: string
        partial: number
      }>).map((index) => ({
        name: index.name,
        unique: index.unique,
        origin: index.origin,
        partial: index.partial,
        columns: db.prepare(`PRAGMA index_xinfo(${identifier(index.name)})`).all(),
      })).sort((left, right) => left.name.localeCompare(right.name))
      return { name, withoutRowid, strict, columns, foreignKeys, indexes }
    })

  const schemaObjects = db.prepare(`
    SELECT type, name, tbl_name AS tableName, sql
    FROM sqlite_schema
    WHERE type IN ('view', 'trigger')
      AND name NOT LIKE 'sqlite_%'
    ORDER BY type, name
  `).all()

  return JSON.stringify({ tables, schemaObjects })
}
