import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CURRENT_EPOCH_BASELINE_REVISION,
  CURRENT_SCHEMA_EPOCH,
  CURRENT_SCHEMA_REVISION,
} from './core-migrations/current-schema'
import { applicationSchemaFingerprint } from './core-migrations/fingerprint'
import {
  legacyEpoch0Migrations,
  legacyGithubRemote,
} from './core-migrations/legacy-epoch-0'
import { LEGACY_EPOCH_0_MANIFEST } from './core-migrations/legacy-epoch-0-manifest'
import { coreMigrations } from './core-migrations/registry'
import { defineMigration } from './core-migrations/Migration'
import {
  executeMigration,
  migrationChecksum,
  runCoreMigrations,
  validateActiveMigrationState,
  validateMigrations,
} from './core-migrations/runner'
import { SqliteSchema } from './core-migrations/Schema'

const openDatabases: Database.Database[] = []

const syntheticActiveMigration9 = defineMigration({
  id: 9,
  name: 'synthetic-active-9',
  revision: 1,
  checksumSource: 'synthetic active migration 9',
  up(schema) {
    schema.exec('CREATE TABLE synthetic_active_9 (id INTEGER PRIMARY KEY)')
  },
})

const syntheticActiveMigration10 = defineMigration({
  id: 10,
  name: 'synthetic-active-10',
  revision: 1,
  checksumSource: 'synthetic active migration 10',
  up(schema) {
    schema.exec('CREATE TABLE synthetic_active_10 (id INTEGER PRIMARY KEY)')
  },
})

const syntheticManualMigration9 = defineMigration({
  ...syntheticActiveMigration9,
  name: 'synthetic-manual-9',
  checksumSource: 'synthetic manual migration 9',
  transaction: 'manual',
})

function appliedRow(migration: typeof syntheticActiveMigration9) {
  return {
    id: migration.id,
    name: migration.name,
    checksum: migrationChecksum(migration),
  }
}

function snapshotContainedMigration9(onUp: () => void) {
  return defineMigration({
    id: 9,
    name: 'snapshot-contained-9',
    revision: 1,
    checksumSource: 'synthetic revision 9 already represented by the current snapshot',
    up() {
      onUp()
    },
  })
}

function memoryDatabase(): Database.Database {
  const db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  openDatabases.push(db)
  return db
}

function applyLegacyMigrations(db: Database.Database, through: number): void {
  db.exec(`
    CREATE TABLE app_migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      app_version TEXT
    )
  `)
  const schema = new SqliteSchema(db)
  for (const migration of legacyEpoch0Migrations.filter(({ id }) => id <= through)) {
    db.transaction(() => {
      migration.up(schema)
      db.prepare(`
        INSERT INTO app_migrations (id, name, checksum, applied_at, duration_ms, app_version)
        VALUES (?, ?, ?, 1, 0, 'fixture')
      `).run(migration.id, migration.name, migrationChecksum(migration))
    })()
  }
}

function schemaState(db: Database.Database): { epoch: number; revision: number } {
  return db.prepare('SELECT epoch, revision FROM app_schema WHERE singleton = 1').get() as {
    epoch: number
    revision: number
  }
}

afterEach(() => {
  for (const db of openDatabases.splice(0)) db.close()
})

describe('database migrations', () => {
  it('keeps only post-checkpoint migrations in the active registry', () => {
    expect(() => validateMigrations(coreMigrations, CURRENT_EPOCH_BASELINE_REVISION)).not.toThrow()
    expect(coreMigrations).toEqual([])
    expect(CURRENT_SCHEMA_REVISION).toBe(CURRENT_EPOCH_BASELINE_REVISION)
  })

  it('accepts a contiguous active revision 9 journal', () => {
    expect(() => validateActiveMigrationState(
      [appliedRow(syntheticActiveMigration9)],
      [syntheticActiveMigration9],
      9,
    )).not.toThrow()
  })

  it('rejects an active journal that begins at revision 10', () => {
    expect(() => validateActiveMigrationState(
      [appliedRow(syntheticActiveMigration10)],
      [syntheticActiveMigration9, syntheticActiveMigration10],
      10,
    )).toThrow('expected 9, found 10')
  })

  it('rejects revision 9 metadata with an empty active journal', () => {
    expect(() => validateActiveMigrationState([], [syntheticActiveMigration9], 9))
      .toThrow('journal ends at revision 8')
  })

  it('materializes snapshot-contained revision 9 on fresh bootstrap and restarts without executing it', () => {
    const db = memoryDatabase()
    let upCalls = 0
    const migration = snapshotContainedMigration9(() => { upCalls += 1 })

    expect(runCoreMigrations(db, [migration], 'test', 9)).toEqual({ applied: [] })
    expect(upCalls).toBe(0)
    expect(schemaState(db)).toEqual({ epoch: 1, revision: 9 })
    expect(db.prepare('SELECT id, name, checksum, duration_ms, app_version FROM app_migrations').get()).toEqual({
      id: 9,
      name: migration.name,
      checksum: migrationChecksum(migration),
      duration_ms: 0,
      app_version: 'test',
    })

    expect(runCoreMigrations(db, [migration], 'test', 9)).toEqual({ applied: [] })
    expect(upCalls).toBe(0)
  })

  it('executes revision 9 when a legacy baseline database still needs it', () => {
    const db = memoryDatabase()
    applyLegacyMigrations(db, 8)
    let upCalls = 0
    const migration = snapshotContainedMigration9(() => { upCalls += 1 })

    expect(runCoreMigrations(db, [migration], 'test', 9)).toEqual({ applied: [9] })
    expect(upCalls).toBe(1)
    expect(schemaState(db)).toEqual({ epoch: 1, revision: 9 })
    expect(db.prepare('SELECT id, name FROM app_migrations WHERE id = 9').get()).toEqual({
      id: 9,
      name: migration.name,
    })
  })

  it('runs post-checkpoint migrations before verifying the latest schema', () => {
    const db = memoryDatabase()
    applyLegacyMigrations(db, 8)
    db.exec('ALTER TABLE agents DROP COLUMN model')
    const restoreCurrentSchema = defineMigration({
      id: 9,
      name: 'restore-current-schema',
      revision: 1,
      checksumSource: 'restore agents.model for migration ordering test',
      up(schema) {
        schema.exec('ALTER TABLE agents ADD COLUMN model TEXT')
      },
    })

    expect(runCoreMigrations(db, [restoreCurrentSchema], 'test', 9)).toEqual({ applied: [9] })
    expect(schemaState(db)).toEqual({ epoch: 1, revision: 9 })
  })

  it('records and stamps a successful manual migration together', () => {
    const db = memoryDatabase()
    runCoreMigrations(db, coreMigrations, 'test')

    executeMigration(db, new SqliteSchema(db), syntheticManualMigration9, 'test', true)

    expect(db.prepare('SELECT id, name FROM app_migrations WHERE id = 9').get()).toEqual({
      id: 9,
      name: 'synthetic-manual-9',
    })
    expect(schemaState(db)).toEqual({ epoch: 1, revision: 9 })
  })

  it('rolls back the manual journal insert when its schema stamp fails', () => {
    const db = memoryDatabase()
    runCoreMigrations(db, coreMigrations, 'test')
    db.exec(`
      CREATE TRIGGER reject_schema_stamp
      BEFORE UPDATE ON app_schema
      BEGIN
        SELECT RAISE(ABORT, 'reject stamp');
      END
    `)

    expect(() => executeMigration(
      db,
      new SqliteSchema(db),
      syntheticManualMigration9,
      'test',
      true,
    )).toThrow('reject stamp')
    expect(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'synthetic_active_9'").get()).toEqual({ 1: 1 })
    expect(db.prepare('SELECT COUNT(*) AS count FROM app_migrations').get()).toEqual({ count: 0 })
    expect(schemaState(db)).toEqual({ epoch: 1, revision: 8 })
  })

  it('freezes the released legacy migration identities and checksums', () => {
    expect(legacyEpoch0Migrations.map((migration) => ({
      id: migration.id,
      name: migration.name,
      checksum: migrationChecksum(migration),
    }))).toEqual(LEGACY_EPOCH_0_MANIFEST)
  })

  it('creates an empty database directly at the current checkpoint', () => {
    const db = memoryDatabase()

    expect(runCoreMigrations(db, coreMigrations, 'test')).toEqual({ applied: [] })
    expect(schemaState(db)).toEqual({ epoch: CURRENT_SCHEMA_EPOCH, revision: CURRENT_SCHEMA_REVISION })
    expect(db.prepare('SELECT COUNT(*) AS count FROM app_migrations').get()).toEqual({ count: 0 })
    expect(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'queued_messages'").get()).toEqual({ 1: 1 })
  })

  it('upgrades a partial released history and preserves transformed user data', () => {
    const db = memoryDatabase()
    applyLegacyMigrations(db, 1)
    db.prepare(`
      INSERT INTO projects (path, name, repo, last_opened_at, sort_order)
      VALUES ('/repo', 'Repo', 'owner/repo', 10, 0)
    `).run()
    db.prepare(`
      INSERT INTO sessions (local_id, project_path, work_item_key, work_item_title, started_at, last_activity_at)
      VALUES ('session-1', '/repo', 'legacy-key', 'Issue', 10, 10)
    `).run()
    db.prepare(`
      INSERT INTO agents (local_id, session_local_id, started_at, last_activity_at)
      VALUES ('agent-1', 'session-1', 10, 10)
    `).run()
    db.prepare(`
      INSERT INTO plans (id, project_id, session_id, work_item_id, title, created_at, updated_at)
      VALUES ('plan-1', '/repo', 'session-1', 'ambiguous', 'Plan', 10, 11)
    `).run()
    db.prepare(`
      INSERT INTO plugin_registry (id, name, version, manifest, source, installed_at)
      VALUES ('plugin-1', 'Plugin', '1.0.0', '{"permissions":["read"]}', 'bundled', 10)
    `).run()

    expect(runCoreMigrations(db, coreMigrations, 'test').applied).toEqual([2, 3, 4, 5, 6, 7, 8])
    expect(schemaState(db)).toEqual({ epoch: 1, revision: 8 })
    expect(JSON.parse((db.prepare("SELECT remotes FROM projects WHERE path = '/repo'").get() as { remotes: string }).remotes)).toEqual([
      legacyGithubRemote('owner/repo'),
    ])
    expect(db.prepare("SELECT session_id, work_item_id FROM plans WHERE id = 'plan-1'").get()).toEqual({
      session_id: null,
      work_item_id: null,
    })
    expect(db.prepare("SELECT plan_id, session_local_id FROM plan_sessions WHERE plan_id = 'plan-1'").get()).toEqual({
      plan_id: 'plan-1',
      session_local_id: 'session-1',
    })
    expect(db.prepare("SELECT harness_id, model FROM agents WHERE local_id = 'agent-1'").get()).toEqual({
      harness_id: null,
      model: null,
    })
  })

  it('produces the same application schema by bootstrap and released upgrade', () => {
    const fresh = memoryDatabase()
    const upgraded = memoryDatabase()
    runCoreMigrations(fresh, coreMigrations, 'test')
    applyLegacyMigrations(upgraded, 8)

    expect(runCoreMigrations(upgraded, coreMigrations, 'test')).toEqual({ applied: [] })
    expect(applicationSchemaFingerprint(upgraded)).toBe(applicationSchemaFingerprint(fresh))
  })

  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    'upgrades a released revision %s fixture to the checkpoint',
    (revision) => {
      const db = memoryDatabase()
      applyLegacyMigrations(db, revision)

      expect(runCoreMigrations(db, coreMigrations, 'test').applied).toEqual(
        legacyEpoch0Migrations.filter(({ id }) => id > revision).map(({ id }) => id),
      )
      expect(schemaState(db)).toEqual({ epoch: 1, revision: 8 })
    },
  )

  it('adopts a verified unjournaled current schema', () => {
    const db = memoryDatabase()
    runCoreMigrations(db, coreMigrations, 'test')
    db.exec('DROP TABLE app_schema; DROP TABLE app_migrations;')

    expect(runCoreMigrations(db, coreMigrations, 'test')).toEqual({ applied: [] })
    expect(schemaState(db)).toEqual({ epoch: 1, revision: 8 })
  })

  it('rejects a changed released checksum before adding schema metadata', () => {
    const db = memoryDatabase()
    applyLegacyMigrations(db, 1)
    db.prepare("UPDATE app_migrations SET checksum = 'changed' WHERE id = 1").run()

    expect(() => runCoreMigrations(db, coreMigrations, 'test')).toThrow('released migrations are immutable')
    expect(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'app_schema'").get()).toBeUndefined()
  })

  it('rejects gaps in released history', () => {
    const db = memoryDatabase()
    applyLegacyMigrations(db, 2)
    db.prepare('DELETE FROM app_migrations WHERE id = 1').run()

    expect(() => runCoreMigrations(db, coreMigrations, 'test')).toThrow('not contiguous')
  })

  it('rejects a database from a newer revision without changing its metadata', () => {
    const db = memoryDatabase()
    runCoreMigrations(db, coreMigrations, 'test')
    db.prepare('UPDATE app_schema SET revision = 9').run()

    expect(() => runCoreMigrations(db, coreMigrations, 'test')).toThrow("newer than this build's revision")
    expect(schemaState(db)).toEqual({ epoch: 1, revision: 9 })
    expect(db.prepare('SELECT COUNT(*) AS count FROM app_migrations').get()).toEqual({ count: 0 })
  })

  it('rejects a newer schema epoch without changing its metadata', () => {
    const db = memoryDatabase()
    runCoreMigrations(db, coreMigrations, 'test')
    db.prepare('UPDATE app_schema SET epoch = 2').run()

    expect(() => runCoreMigrations(db, coreMigrations, 'test')).toThrow('epoch 2 is newer')
    expect(schemaState(db)).toEqual({ epoch: 2, revision: 8 })
  })

  it('converts legacy GitHub repo slugs to provider-neutral remote metadata', () => {
    expect(legacyGithubRemote('owner/repo')).toEqual({
      name: 'origin',
      url: 'https://github.com/owner/repo',
      provider: 'github',
      repository: 'owner/repo',
    })
  })
})
