import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createCurrentSchema,
  CURRENT_SCHEMA_EPOCH,
  CURRENT_SCHEMA_REVISION,
  OLDEST_SUPPORTED_SCHEMA_EPOCH,
} from './core-migrations/current-schema'
import { applicationSchemaFingerprint } from './core-migrations/fingerprint'
import { LEGACY_UPGRADE_TARGET, upgradeUnstampedDatabase } from './core-migrations/runner'
import { prepareDatabase } from './index'
import {
  readExpectedData,
  readFixtureIndex,
  readFixtureSql,
  rowCounts,
  tableData,
} from './tooling/fixtures'

const directories: string[] = []
const openDatabases: Database.Database[] = []

afterEach(() => {
  for (const db of openDatabases.splice(0)) if (db.open) db.close()
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

function memoryFixture(file: string): Database.Database {
  const db = new Database(':memory:')
  openDatabases.push(db)
  db.exec(readFixtureSql(file))
  db.pragma('foreign_keys = ON')
  return db
}

function fileFixture(file: string): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-fixture-'))
  directories.push(directory)
  const db = new Database(path.join(directory, 'agentkeeper.db'))
  db.exec(readFixtureSql(file))
  db.close()
  return directory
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

const fixtures = readFixtureIndex().fixtures
const supported = fixtures.filter(({ epoch }) => epoch >= OLDEST_SUPPORTED_SCHEMA_EPOCH)

describe('released database fixtures through startup', () => {
  const fingerprint = bootstrapFingerprint()

  for (const fixture of supported) {
    it(`upgrades ${fixture.file} (${fixture.source}) to epoch ${CURRENT_SCHEMA_EPOCH} revision ${CURRENT_SCHEMA_REVISION}`, async () => {
      const directory = fileFixture(fixture.file)
      const source = memoryFixture(fixture.file)
      const before = rowCounts(source)

      const { sqlite } = await prepareDatabase({ userDataPath: directory, appVersion: 'fixture-test' })
      openDatabases.push(sqlite)

      expect(sqlite.prepare('SELECT epoch, revision FROM app_schema').get())
        .toEqual({ epoch: CURRENT_SCHEMA_EPOCH, revision: CURRENT_SCHEMA_REVISION })
      expect(applicationSchemaFingerprint(sqlite)).toBe(fingerprint)
      expect(sqlite.pragma('integrity_check', { simple: true })).toBe('ok')
      expect(sqlite.pragma('foreign_key_check')).toEqual([])
      const after = rowCounts(sqlite)
      for (const [table, count] of Object.entries(before)) {
        if (!(table in after) || fixture.allowRowLoss?.includes(table)) continue
        expect({ table, count: after[table] }).toEqual({ table, count })
      }
    })
  }
})

// The legacy module is frozen, so its output is checked against what the
// released runner produced no matter how far the current schema has moved.
describe('released epoch-0 fixtures through the legacy module', () => {
  for (const fixture of fixtures.filter(({ epoch, expectedData }) => epoch === 0 && expectedData)) {
    it(`reproduces the released upgrade of ${fixture.file}`, () => {
      const db = memoryFixture(fixture.file)

      const applied = upgradeUnstampedDatabase(db, 'fixture-test')

      if (fixture.journaled !== false) {
        expect(applied).toEqual(Array.from({ length: 8 - fixture.revision }, (_, index) => fixture.revision + index + 1))
      }
      expect(db.prepare('SELECT epoch, revision FROM app_schema').get()).toEqual(LEGACY_UPGRADE_TARGET)
      expect(tableData(db)).toEqual(readExpectedData(fixture.expectedData!))
    })
  }

  it('keeps the released legacy journal as diagnostics after stamping', () => {
    const db = memoryFixture('epoch-0/revision-3.sql')
    const before = db.prepare('SELECT id, name, checksum, applied_at FROM app_migrations ORDER BY id').all()

    upgradeUnstampedDatabase(db, 'fixture-test')

    expect(db.prepare('SELECT id, name, checksum, applied_at FROM app_migrations WHERE id <= 3 ORDER BY id').all()).toEqual(before)
  })
})

describe('restart after a released upgrade', () => {
  it('is idempotent', async () => {
    const directory = fileFixture('epoch-0/revision-1.sql')
    const first = await prepareDatabase({ userDataPath: directory, appVersion: 'fixture-test' })
    const data = tableData(first.sqlite)
    first.sqlite.close()

    const second = await prepareDatabase({ userDataPath: directory, appVersion: 'fixture-test' })
    openDatabases.push(second.sqlite)

    expect(second.result.applied).toEqual([])
    expect(tableData(second.sqlite)).toEqual(data)
  })
})
