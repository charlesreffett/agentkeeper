import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CURRENT_EPOCH_BASELINE_REVISION,
  CURRENT_SCHEMA_EPOCH,
  CURRENT_SCHEMA_REVISION,
} from './core-migrations/current-schema'
import {
  legacyEpoch0Migrations,
  legacyGithubRemote,
} from './core-migrations/legacy-epoch-0'
import { LEGACY_EPOCH_0_MANIFEST } from './core-migrations/legacy-epoch-0-manifest'
import { coreMigrations } from './core-migrations/registry'
import { defineMigration } from './core-migrations/Migration'
import {
  LEGACY_UPGRADE_TARGET,
  upgradeUnstampedDatabase,
  executeMigration,
  migrationChecksum,
  runCoreMigrations,
  validateActiveMigrationState,
  validateMigrations,
} from './core-migrations/runner'
import { SqliteSchema } from './core-migrations/Schema'

const openDatabases: Database.Database[] = []

// Runner mechanics are exercised with synthetic registries placed directly
// after the checkpoint baseline, so these tests do not depend on how many real
// active migrations exist.
const BASE = CURRENT_EPOCH_BASELINE_REVISION
const NEXT = BASE + 1

const syntheticNext = defineMigration({
  id: NEXT,
  name: 'synthetic-next',
  revision: 1,
  checksumSource: 'synthetic first active migration',
  up(schema) {
    schema.exec('CREATE TABLE synthetic_next (id INTEGER PRIMARY KEY)')
  },
})

const syntheticAfterNext = defineMigration({
  id: NEXT + 1,
  name: 'synthetic-after-next',
  revision: 1,
  checksumSource: 'synthetic second active migration',
  up(schema) {
    schema.exec('CREATE TABLE synthetic_after_next (id INTEGER PRIMARY KEY)')
  },
})

const syntheticManualNext = defineMigration({
  ...syntheticNext,
  name: 'synthetic-manual-next',
  checksumSource: 'synthetic manual migration',
  transaction: 'manual',
})

function appliedRow(migration: typeof syntheticNext) {
  return {
    id: migration.id,
    name: migration.name,
    checksum: migrationChecksum(migration),
  }
}

function snapshotContainedNext(onUp: () => void) {
  return defineMigration({
    id: NEXT,
    name: 'snapshot-contained-next',
    revision: 1,
    checksumSource: 'synthetic revision already represented by the current snapshot',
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

function bootstrapAtBaseline(db: Database.Database): void {
  runCoreMigrations(db, [], 'test', BASE)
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
  it('keeps the active registry contiguous after the checkpoint', () => {
    expect(() => validateMigrations(coreMigrations, BASE)).not.toThrow()
    expect(CURRENT_SCHEMA_REVISION).toBe(BASE + coreMigrations.length)
  })

  it('accepts a contiguous active journal', () => {
    expect(() => validateActiveMigrationState([appliedRow(syntheticNext)], [syntheticNext], NEXT)).not.toThrow()
  })

  it('rejects an active journal that skips the first post-checkpoint revision', () => {
    expect(() => validateActiveMigrationState(
      [appliedRow(syntheticAfterNext)],
      [syntheticNext, syntheticAfterNext],
      NEXT + 1,
    )).toThrow(`expected ${NEXT}, found ${NEXT + 1}`)
  })

  it('rejects metadata ahead of an empty active journal', () => {
    expect(() => validateActiveMigrationState([], [syntheticNext], NEXT))
      .toThrow(`journal ends at revision ${BASE}`)
  })

  it('materializes snapshot-contained migrations on fresh bootstrap and restarts without executing them', () => {
    const db = memoryDatabase()
    let upCalls = 0
    const migration = snapshotContainedNext(() => { upCalls += 1 })

    expect(runCoreMigrations(db, [migration], 'test', NEXT)).toEqual({ applied: [] })
    expect(upCalls).toBe(0)
    expect(schemaState(db)).toEqual({ epoch: CURRENT_SCHEMA_EPOCH, revision: NEXT })
    expect(db.prepare('SELECT id, name, checksum, duration_ms, app_version FROM app_migrations').get()).toEqual({
      id: NEXT,
      name: migration.name,
      checksum: migrationChecksum(migration),
      duration_ms: 0,
      app_version: 'test',
    })

    expect(runCoreMigrations(db, [migration], 'test', NEXT)).toEqual({ applied: [] })
    expect(upCalls).toBe(0)
  })

  it('executes pending active migrations on a database stamped at the baseline', () => {
    const db = memoryDatabase()
    bootstrapAtBaseline(db)
    let upCalls = 0
    const migration = snapshotContainedNext(() => { upCalls += 1 })

    expect(runCoreMigrations(db, [migration], 'test', NEXT)).toEqual({ applied: [NEXT] })
    expect(upCalls).toBe(1)
    expect(schemaState(db)).toEqual({ epoch: CURRENT_SCHEMA_EPOCH, revision: NEXT })
    expect(db.prepare('SELECT id, name FROM app_migrations WHERE id = ?').get(NEXT)).toEqual({ id: NEXT, name: migration.name })
  })

  it('runs post-checkpoint migrations before verifying the latest schema', () => {
    const db = memoryDatabase()
    bootstrapAtBaseline(db)
    db.exec('ALTER TABLE agents DROP COLUMN model')
    const restoreCurrentSchema = defineMigration({
      id: NEXT,
      name: 'restore-current-schema',
      revision: 1,
      checksumSource: 'restore agents.model for migration ordering test',
      up(schema) {
        schema.exec('ALTER TABLE agents ADD COLUMN model TEXT')
      },
    })

    expect(runCoreMigrations(db, [restoreCurrentSchema], 'test', NEXT)).toEqual({ applied: [NEXT] })
    expect(schemaState(db)).toEqual({ epoch: CURRENT_SCHEMA_EPOCH, revision: NEXT })
  })

  it('records and stamps a successful manual migration together', () => {
    const db = memoryDatabase()
    bootstrapAtBaseline(db)

    executeMigration(db, new SqliteSchema(db), syntheticManualNext, 'test', true)

    expect(db.prepare('SELECT id, name FROM app_migrations WHERE id = ?').get(NEXT)).toEqual({ id: NEXT, name: 'synthetic-manual-next' })
    expect(schemaState(db)).toEqual({ epoch: CURRENT_SCHEMA_EPOCH, revision: NEXT })
  })

  it('rolls back the manual journal insert when its schema stamp fails', () => {
    const db = memoryDatabase()
    bootstrapAtBaseline(db)
    db.exec(`
      CREATE TRIGGER reject_schema_stamp
      BEFORE UPDATE ON app_schema
      BEGIN
        SELECT RAISE(ABORT, 'reject stamp');
      END
    `)

    expect(() => executeMigration(db, new SqliteSchema(db), syntheticManualNext, 'test', true)).toThrow('reject stamp')
    expect(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'synthetic_next'").get()).toEqual({ 1: 1 })
    expect(db.prepare('SELECT COUNT(*) AS count FROM app_migrations').get()).toEqual({ count: 0 })
    expect(schemaState(db)).toEqual({ epoch: CURRENT_SCHEMA_EPOCH, revision: BASE })
  })

  it('freezes the released legacy migration identities and checksums', () => {
    expect(legacyEpoch0Migrations.map((migration) => ({
      id: migration.id,
      name: migration.name,
      checksum: migrationChecksum(migration),
    }))).toEqual(LEGACY_EPOCH_0_MANIFEST)
  })

  it('creates an empty database directly at the current revision', () => {
    const db = memoryDatabase()

    expect(runCoreMigrations(db, coreMigrations, 'test')).toEqual({ applied: [] })
    expect(schemaState(db)).toEqual({ epoch: CURRENT_SCHEMA_EPOCH, revision: CURRENT_SCHEMA_REVISION })
    expect(db.prepare('SELECT id FROM app_migrations ORDER BY id').pluck().all()).toEqual(coreMigrations.map(({ id }) => id))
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

    expect(upgradeUnstampedDatabase(db, 'test')).toEqual([2, 3, 4, 5, 6, 7, 8])
    expect(schemaState(db)).toEqual(LEGACY_UPGRADE_TARGET)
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

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('resumes a legacy history recorded through revision %s', (revision) => {
    const db = memoryDatabase()
    applyLegacyMigrations(db, revision)

    expect(upgradeUnstampedDatabase(db, 'test')).toEqual(
      legacyEpoch0Migrations.filter(({ id }) => id > revision).map(({ id }) => id),
    )
    expect(schemaState(db)).toEqual(LEGACY_UPGRADE_TARGET)
  })

  it('rejects a legacy database that diverged from the released checkpoint shape', () => {
    const db = memoryDatabase()
    applyLegacyMigrations(db, 8)
    db.exec('ALTER TABLE agents DROP COLUMN model')

    expect(() => upgradeUnstampedDatabase(db, 'test')).toThrow('did not reach the epoch 1 checkpoint schema')
    expect(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'app_schema'").get()).toBeUndefined()
  })

  it('adopts an unjournaled database only when it matches the legacy checkpoint', () => {
    const db = memoryDatabase()
    applyLegacyMigrations(db, 8)
    db.exec('DROP TABLE app_migrations')

    expect(upgradeUnstampedDatabase(db, 'test')).toEqual([])
    expect(schemaState(db)).toEqual(LEGACY_UPGRADE_TARGET)
  })

  it('rejects a changed released checksum before adding schema metadata', () => {
    const db = memoryDatabase()
    applyLegacyMigrations(db, 1)
    db.prepare("UPDATE app_migrations SET checksum = 'changed' WHERE id = 1").run()

    expect(() => upgradeUnstampedDatabase(db, 'test')).toThrow('released migrations are immutable')
    expect(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'app_schema'").get()).toBeUndefined()
  })

  it('rejects gaps in released history', () => {
    const db = memoryDatabase()
    applyLegacyMigrations(db, 2)
    db.prepare('DELETE FROM app_migrations WHERE id = 1').run()

    expect(() => upgradeUnstampedDatabase(db, 'test')).toThrow('not contiguous')
  })

  it('rejects a database from a newer revision without changing its metadata', () => {
    const db = memoryDatabase()
    runCoreMigrations(db, coreMigrations, 'test')
    const journal = db.prepare('SELECT COUNT(*) AS count FROM app_migrations').get()
    db.prepare('UPDATE app_schema SET revision = ?').run(CURRENT_SCHEMA_REVISION + 1)

    expect(() => runCoreMigrations(db, coreMigrations, 'test')).toThrow("newer than this build's revision")
    expect(schemaState(db)).toEqual({ epoch: CURRENT_SCHEMA_EPOCH, revision: CURRENT_SCHEMA_REVISION + 1 })
    expect(db.prepare('SELECT COUNT(*) AS count FROM app_migrations').get()).toEqual(journal)
  })

  it('rejects a newer schema epoch without changing its metadata', () => {
    const db = memoryDatabase()
    runCoreMigrations(db, coreMigrations, 'test')
    db.prepare('UPDATE app_schema SET epoch = ?').run(CURRENT_SCHEMA_EPOCH + 1)

    expect(() => runCoreMigrations(db, coreMigrations, 'test')).toThrow(`epoch ${CURRENT_SCHEMA_EPOCH + 1} is newer`)
    expect(schemaState(db)).toEqual({ epoch: CURRENT_SCHEMA_EPOCH + 1, revision: CURRENT_SCHEMA_REVISION })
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
