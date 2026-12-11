import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { DB_DIRECTORY } from './lock'

export const FIXTURE_DIRECTORY = path.join(DB_DIRECTORY, 'fixtures')

export interface FixtureEntry {
  readonly file: string
  readonly epoch: number
  readonly revision: number
  /** `commit:<sha>` or `release:<tag>`; the build whose code wrote the file. */
  readonly source: string
  readonly journaled?: boolean
  /** `<file>#<key>` naming the table data the upgraded database must contain. */
  readonly expectedData?: string
  /** Tables whose rows a released migration deliberately deletes. */
  readonly allowRowLoss?: readonly string[]
}

export interface FixtureIndex {
  readonly version: 1
  readonly fixtures: readonly FixtureEntry[]
}

export function readFixtureIndex(): FixtureIndex {
  return JSON.parse(fs.readFileSync(path.join(FIXTURE_DIRECTORY, 'index.json'), 'utf8')) as FixtureIndex
}

// The sqlite3 CLI restores sqlite_sequence through writable_schema, which
// better-sqlite3's defensive mode rejects. AUTOINCREMENT tables in the dump
// create sqlite_sequence themselves, so only those lines are dropped.
export function readFixtureSql(file: string): string {
  return fs.readFileSync(path.join(FIXTURE_DIRECTORY, file), 'utf8')
    .split('\n')
    .filter((line) => !/^PRAGMA writable_schema=|^CREATE TABLE IF NOT EXISTS sqlite_sequence\(/.test(line))
    .join('\n')
}

export function readExpectedData(reference: string): Record<string, unknown[]> {
  const [file, key] = reference.split('#')
  const data = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIRECTORY, file!), 'utf8')) as Record<string, Record<string, unknown[]>>
  const expected = data[key!]
  if (!expected) throw new Error(`Expected data '${reference}' does not exist`)
  return expected
}

export function applicationTables(db: Database.Database): string[] {
  return (db.prepare(`
    SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('app_migrations', 'app_schema')
    ORDER BY name
  `).all() as Array<{ name: string }>).map(({ name }) => name)
}

export function tableData(db: Database.Database): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {}
  for (const name of applicationTables(db)) {
    const columns = (db.prepare(`PRAGMA table_info("${name}")`).all() as Array<{ name: string }>)
      .map((column) => `"${column.name}"`)
    out[name] = db.prepare(`SELECT * FROM "${name}" ORDER BY ${columns.join(', ')}`).all()
  }
  return out
}

export function rowCounts(db: Database.Database): Record<string, number> {
  return Object.fromEntries(applicationTables(db).map((name) => [
    name,
    (db.prepare(`SELECT COUNT(*) AS count FROM "${name}"`).get() as { count: number }).count,
  ]))
}
