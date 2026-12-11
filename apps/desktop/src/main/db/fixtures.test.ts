import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { createCurrentSchema } from './core-migrations/current-schema'
import { applicationSchemaFingerprint } from './core-migrations/fingerprint'
import { coreMigrations } from './core-migrations/registry'
import { runCoreMigrations } from './core-migrations/runner'

const FIXTURES = path.join(__dirname, 'fixtures', 'epoch-0')
const expectedData = JSON.parse(
  fs.readFileSync(path.join(FIXTURES, 'expected-revision-8-data.json'), 'utf8'),
) as Record<string, Record<string, unknown[]>>

const openDatabases: Database.Database[] = []

afterEach(() => {
  for (const db of openDatabases.splice(0)) db.close()
})

function loadFixture(name: string): Database.Database {
  const db = new Database(':memory:')
  openDatabases.push(db)
  // The sqlite3 CLI restores sqlite_sequence through writable_schema, which
  // better-sqlite3's defensive mode rejects. AUTOINCREMENT tables in the dump
  // create sqlite_sequence themselves, so only those lines are dropped.
  const sql = fs.readFileSync(path.join(FIXTURES, `${name}.sql`), 'utf8')
    .split('\n')
    .filter((line) => !/^PRAGMA writable_schema=|^CREATE TABLE IF NOT EXISTS sqlite_sequence\(/.test(line))
    .join('\n')
  db.exec(sql)
  db.pragma('foreign_keys = ON')
  return db
}

function bootstrapFingerprint(): string {
  const db = new Database(':memory:')
  try {
    db.pragma('foreign_keys = ON')
    createCurrentSchema(db, 'fixture-test')
    return applicationSchemaFingerprint(db)
  } finally {
    db.close()
  }
}

function tableData(db: Database.Database): Record<string, unknown[]> {
  const tables = db.prepare(`
    SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('app_migrations', 'app_schema')
    ORDER BY name
  `).all() as Array<{ name: string }>
  const out: Record<string, unknown[]> = {}
  for (const { name } of tables) {
    const columns = (db.prepare(`PRAGMA table_info("${name}")`).all() as Array<{ name: string }>)
      .map((column) => `"${column.name}"`)
    out[name] = db.prepare(`SELECT * FROM "${name}" ORDER BY ${columns.join(', ')}`).all()
  }
  return out
}

function schemaState(db: Database.Database) {
  return db.prepare('SELECT epoch, revision FROM app_schema WHERE singleton = 1').get()
}

describe('released epoch-0 fixtures', () => {
  const fingerprint = bootstrapFingerprint()

  for (let revision = 1; revision <= 8; revision += 1) {
    it(`upgrades a released revision ${revision} database exactly as released builds did`, () => {
      const db = loadFixture(`revision-${revision}`)

      const result = runCoreMigrations(db, coreMigrations, 'fixture-test')

      expect(result.applied).toEqual(
        Array.from({ length: 8 - revision }, (_, index) => revision + index + 1),
      )
      expect(schemaState(db)).toEqual({ epoch: 1, revision: 8 })
      expect(applicationSchemaFingerprint(db)).toBe(fingerprint)
      expect(tableData(db)).toEqual(expectedData[`revision-${revision}`])
      expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
      expect(db.pragma('foreign_key_check')).toEqual([])
    })
  }

  it('keeps the released legacy journal as diagnostics after stamping', () => {
    const db = loadFixture('revision-3')
    const before = db.prepare('SELECT id, name, checksum, applied_at FROM app_migrations ORDER BY id').all()

    runCoreMigrations(db, coreMigrations, 'fixture-test')

    const after = db.prepare('SELECT id, name, checksum, applied_at FROM app_migrations WHERE id <= 3 ORDER BY id').all()
    expect(after).toEqual(before)
    expect(db.prepare('SELECT id FROM app_migrations ORDER BY id').pluck().all()).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('is idempotent on restart after a released upgrade', () => {
    const db = loadFixture('revision-1')
    runCoreMigrations(db, coreMigrations, 'fixture-test')
    const data = tableData(db)

    expect(runCoreMigrations(db, coreMigrations, 'fixture-test').applied).toEqual([])
    expect(tableData(db)).toEqual(data)
  })

  it('adopts a released pre-release schema without a migration journal', () => {
    const db = loadFixture('prerelease-unjournaled')

    const result = runCoreMigrations(db, coreMigrations, 'fixture-test')

    expect(result.applied).toEqual([])
    expect(schemaState(db)).toEqual({ epoch: 1, revision: 8 })
    expect(applicationSchemaFingerprint(db)).toBe(fingerprint)
    expect(tableData(db)).toEqual(expectedData['revision-8'])
  })
})
