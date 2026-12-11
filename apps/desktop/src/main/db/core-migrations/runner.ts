import crypto from 'node:crypto'
import Database from 'better-sqlite3'
import {
  createCurrentSchema,
  CURRENT_EPOCH_BASELINE_REVISION,
  CURRENT_SCHEMA_EPOCH,
  CURRENT_SCHEMA_REVISION,
  MAX_ACTIVE_MIGRATIONS,
  OLDEST_SUPPORTED_SCHEMA_EPOCH,
} from './current-schema'
import { applicationSchemaFingerprint } from './fingerprint'
import { legacyEpoch0Migrations } from './legacy-epoch-0'
import { LEGACY_EPOCH_0_MANIFEST } from './legacy-epoch-0-manifest'
import { SqliteSchema } from './Schema'
import type { Migration, MigrationResult } from './Migration'
import { verifyCurrentSchema } from './verify'

export type { MigrationResult } from './Migration'

/**
 * `newer` and `unsupported-old` databases are left untouched and need a
 * different build. `divergent-history` and `damaged` databases need a backup
 * restore or manual repair.
 */
export type DatabaseCompatibilityReason =
  | 'newer'
  | 'unsupported-old'
  | 'divergent-history'
  | 'damaged'

export interface DetectedSchemaState {
  readonly epoch: number
  readonly revision: number
}

export class DatabaseCompatibilityError extends Error {
  constructor(
    readonly reason: DatabaseCompatibilityReason,
    message: string,
    readonly detected: DetectedSchemaState | null = null,
  ) {
    super(message)
    this.name = 'DatabaseCompatibilityError'
  }
}

export interface AppliedMigration {
  id: number
  name: string
  checksum: string
}

interface SchemaState {
  epoch: number
  revision: number
}

export function migrationChecksum(migration: Migration): string {
  return crypto.createHash('sha256')
    .update(`${migration.id}\n${migration.name}\n${migration.revision}\n${migration.checksumSource}`)
    .digest('hex')
}

export function validateMigrations(
  migrations: readonly Migration[],
  afterRevision = 0,
): void {
  let previous = afterRevision
  const names = new Set<string>()
  for (const migration of migrations) {
    if (!Number.isSafeInteger(migration.id) || migration.id <= 0) {
      throw new Error(`Migration ID must be a positive integer: ${migration.id}`)
    }
    if (migration.id !== previous + 1) {
      throw new Error(`Migration IDs must be contiguous; expected ${previous + 1}, found ${migration.id}`)
    }
    if (names.has(migration.name)) throw new Error(`Duplicate migration name: ${migration.name}`)
    previous = migration.id
    names.add(migration.name)
  }
}

function hasTable(db: Database.Database, table: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined
}

export function hasApplicationTables(db: Database.Database): boolean {
  return db.prepare(`
    SELECT 1 FROM sqlite_master
    WHERE type = 'table'
      AND name NOT LIKE 'sqlite_%'
      AND name NOT IN ('app_schema', 'app_migrations', '__drizzle_migrations')
    LIMIT 1
  `).get() !== undefined
}

function ensureTrackingTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      app_version TEXT
    );
    CREATE TABLE IF NOT EXISTS app_schema (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      epoch INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      app_version TEXT
    );
  `)
}

export function readSchemaState(db: Database.Database): SchemaState | null {
  if (!hasTable(db, 'app_schema')) return null
  const rows = db.prepare('SELECT epoch, revision FROM app_schema ORDER BY singleton').all() as SchemaState[]
  if (rows.length === 0) return null
  if (rows.length !== 1) throw new DatabaseCompatibilityError('damaged', 'Database contains more than one app_schema row')
  return rows[0]!
}

function stampSchema(
  db: Database.Database,
  epoch: number,
  revision: number,
  appVersion: string,
): void {
  db.prepare(`
    INSERT INTO app_schema (singleton, epoch, revision, updated_at, app_version)
    VALUES (1, ?, ?, ?, ?)
    ON CONFLICT(singleton) DO UPDATE SET
      epoch = excluded.epoch,
      revision = excluded.revision,
      updated_at = excluded.updated_at,
      app_version = excluded.app_version
  `).run(epoch, revision, Date.now(), appVersion)
}

function readApplied(db: Database.Database): AppliedMigration[] {
  if (!hasTable(db, 'app_migrations')) return []
  return db.prepare(
    'SELECT id, name, checksum FROM app_migrations ORDER BY id',
  ).all() as AppliedMigration[]
}

function validateAppliedRows(
  rows: readonly AppliedMigration[],
  migrations: readonly Migration[],
  label: string,
  expectedFirstId?: number,
): Map<number, AppliedMigration> {
  const known = new Map(migrations.map((migration) => [migration.id, migration]))
  let expectedId = expectedFirstId ?? rows[0]?.id
  const applied = new Map<number, AppliedMigration>()
  for (const row of rows) {
    if (!Number.isSafeInteger(row.id) || expectedId === undefined || row.id !== expectedId) {
      throw new DatabaseCompatibilityError(
        'divergent-history',
        `${label} migration history is not contiguous; expected ${expectedId}, found ${row.id}`,
      )
    }
    expectedId += 1
    const migration = known.get(row.id)
    if (!migration) {
      throw new DatabaseCompatibilityError(
        'divergent-history',
        `Database contains unknown ${label} migration ${row.id} (${row.name})`,
      )
    }
    const expected = migrationChecksum(migration)
    if (row.name !== migration.name || row.checksum !== expected) {
      throw new DatabaseCompatibilityError(
        'divergent-history',
        `Applied migration ${row.id} no longer matches ${migration.name}; released migrations are immutable`,
      )
    }
    applied.set(row.id, row)
  }
  return applied
}

export function executeMigration(
  db: Database.Database,
  schema: SqliteSchema,
  migration: Migration,
  appVersion: string,
  updateSchemaState: boolean,
): void {
  const started = Date.now()
  const apply = () => {
    migration.up(schema)
    const migrationViolations = db.pragma('foreign_key_check') as unknown[]
    if (migrationViolations.length > 0) {
      throw new Error(`Migration ${migration.id} caused ${migrationViolations.length} foreign-key violation(s)`)
    }
  }
  const record = () => {
    db.prepare(`
      INSERT INTO app_migrations (id, name, checksum, applied_at, duration_ms, app_version)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      migration.id,
      migration.name,
      migrationChecksum(migration),
      Date.now(),
      Date.now() - started,
      appVersion,
    )
    if (updateSchemaState) stampSchema(db, CURRENT_SCHEMA_EPOCH, migration.id, appVersion)
  }
  if (migration.transaction === 'manual') {
    apply()
    db.transaction(record)()
  } else {
    db.transaction(() => {
      apply()
      record()
    })()
  }
  console.info(`[db-migration] applied revision=${migration.id} durationMs=${Date.now() - started}`)
}

/**
 * Unstamped databases always become epoch 1 revision 8, the checkpoint the
 * legacy module was frozen against, regardless of the current epoch. Packaged
 * bridges carry them the rest of the way.
 */
export const LEGACY_UPGRADE_TARGET = { epoch: 1, revision: 8 } as const

let legacyFingerprint: string | null = null

function legacyCheckpointFingerprint(): string {
  if (legacyFingerprint) return legacyFingerprint
  const db = new Database(':memory:')
  try {
    db.pragma('foreign_keys = ON')
    const schema = new SqliteSchema(db)
    for (const migration of legacyEpoch0Migrations) migration.up(schema)
    legacyFingerprint = applicationSchemaFingerprint(db)
    return legacyFingerprint
  } finally {
    db.close()
  }
}

function assertLegacyCheckpointSchema(db: Database.Database, message: string): void {
  if (applicationSchemaFingerprint(db) !== legacyCheckpointFingerprint()) {
    throw new DatabaseCompatibilityError('damaged', message)
  }
}

function upgradeLegacyEpoch0(
  db: Database.Database,
  appVersion: string,
): number[] {
  validateMigrations(legacyEpoch0Migrations)
  if (legacyEpoch0Migrations.length !== LEGACY_EPOCH_0_MANIFEST.length) {
    throw new Error('Legacy epoch-0 compatibility module no longer matches its immutable manifest')
  }
  for (const [index, migration] of legacyEpoch0Migrations.entries()) {
    const identity = LEGACY_EPOCH_0_MANIFEST[index]
    if (
      !identity
      || migration.id !== identity.id
      || migration.name !== identity.name
      || migrationChecksum(migration) !== identity.checksum
    ) {
      throw new Error(`Legacy migration ${migration.id} no longer matches its immutable manifest`)
    }
  }
  const appliedRows = readApplied(db)
  const applied = validateAppliedRows(appliedRows, legacyEpoch0Migrations, 'legacy', 1)
  const schema = new SqliteSchema(db)
  const newlyApplied: number[] = []
  for (const migration of legacyEpoch0Migrations) {
    if (applied.has(migration.id)) continue
    executeMigration(db, schema, migration, appVersion, false)
    newlyApplied.push(migration.id)
  }
  assertLegacyCheckpointSchema(db, 'Legacy database did not reach the epoch 1 checkpoint schema after its released migrations')
  ensureTrackingTables(db)
  db.transaction(() => stampSchema(db, LEGACY_UPGRADE_TARGET.epoch, LEGACY_UPGRADE_TARGET.revision, appVersion))()
  return newlyApplied
}

function adoptUnjournaledLegacySchema(db: Database.Database, appVersion: string): void {
  assertLegacyCheckpointSchema(db, 'Existing unjournaled database does not exactly match the epoch 1 checkpoint schema')
  ensureTrackingTables(db)
  db.transaction(() => stampSchema(db, LEGACY_UPGRADE_TARGET.epoch, LEGACY_UPGRADE_TARGET.revision, appVersion))()
}

/**
 * Brings a database without schema metadata to the epoch 1 checkpoint, either
 * by finishing its released epoch-0 history or by adopting a pre-release
 * database whose schema already matches.
 */
export function upgradeUnstampedDatabase(db: Database.Database, appVersion: string): number[] {
  if (OLDEST_SUPPORTED_SCHEMA_EPOCH > 0) {
    throw new DatabaseCompatibilityError(
      'unsupported-old',
      `Database predates schema epochs; this build supports epoch ${OLDEST_SUPPORTED_SCHEMA_EPOCH} and newer`,
      { epoch: 0, revision: readApplied(db).at(-1)?.id ?? 0 },
    )
  }
  if (readApplied(db).length > 0) return upgradeLegacyEpoch0(db, appVersion)
  adoptUnjournaledLegacySchema(db, appVersion)
  return []
}

function currentRevision(migrations: readonly Migration[]): number {
  return migrations.at(-1)?.id ?? CURRENT_EPOCH_BASELINE_REVISION
}

export function validateActiveMigrationState(
  rows: readonly AppliedMigration[],
  migrations: readonly Migration[],
  revision: number,
): void {
  validateAppliedRows(
    rows,
    migrations,
    'active',
    CURRENT_EPOCH_BASELINE_REVISION + 1,
  )
  const journalRevision = rows.at(-1)?.id ?? CURRENT_EPOCH_BASELINE_REVISION
  if (revision !== journalRevision) {
    throw new DatabaseCompatibilityError(
      'damaged',
      `Database metadata is revision ${revision}, but its active migration journal ends at revision ${journalRevision}`,
      { epoch: CURRENT_SCHEMA_EPOCH, revision },
    )
  }
}

export function hasPendingCoreMigrations(
  db: Database.Database,
  migrations: readonly Migration[],
): boolean {
  if (!hasApplicationTables(db)) return false
  const state = readSchemaState(db)
  if (!state) return true
  if (state.epoch !== CURRENT_SCHEMA_EPOCH) return false
  return state.revision < currentRevision(migrations)
}

export function runCoreMigrations(
  db: Database.Database,
  migrations: readonly Migration[],
  appVersion: string,
  currentSchemaRevision = CURRENT_SCHEMA_REVISION,
): MigrationResult {
  validateMigrations(migrations, CURRENT_EPOCH_BASELINE_REVISION)
  if (migrations.length > MAX_ACTIVE_MIGRATIONS) {
    throw new Error(`Active migration window exceeds its ${MAX_ACTIVE_MIGRATIONS}-migration checkpoint limit`)
  }
  const headRevision = currentRevision(migrations)
  if (headRevision !== currentSchemaRevision) {
    throw new Error(`Migration registry ends at revision ${headRevision}, but current schema is revision ${currentSchemaRevision}`)
  }

  if (!hasApplicationTables(db)) {
    const existingState = readSchemaState(db)
    const existingHistory = readApplied(db)
    if (existingState || existingHistory.length > 0) {
      throw new DatabaseCompatibilityError('damaged', 'Database has migration metadata but no application schema')
    }
    createCurrentSchema(
      db,
      appVersion,
      {
        revision: currentSchemaRevision,
        snapshotMigrations: migrations.map((migration) => ({
          id: migration.id,
          name: migration.name,
          checksum: migrationChecksum(migration),
        })),
      },
    )
    console.info(`[db-migration] bootstrapped epoch=${CURRENT_SCHEMA_EPOCH} revision=${currentSchemaRevision}`)
    verifyCurrentSchema(new SqliteSchema(db))
    return { applied: [] }
  }

  let state = readSchemaState(db)
  const newlyApplied: number[] = []
  if (!state) {
    newlyApplied.push(...upgradeUnstampedDatabase(db, appVersion))
    state = readSchemaState(db)
  }
  if (!state) throw new Error('Database schema metadata was not created')
  console.info(
    `[db-migration] inspected epoch=${state.epoch} revision=${state.revision}`
    + ` supportedEpochs=${OLDEST_SUPPORTED_SCHEMA_EPOCH}-${CURRENT_SCHEMA_EPOCH} buildRevision=${headRevision}`,
  )
  if (state.epoch > CURRENT_SCHEMA_EPOCH) {
    throw new DatabaseCompatibilityError(
      'newer',
      `Database epoch ${state.epoch} is newer than this build's epoch ${CURRENT_SCHEMA_EPOCH}`,
      state,
    )
  }
  // No previous-epoch bridge is embedded yet, so every stamped epoch other
  // than the current one is below the support floor.
  if (state.epoch < CURRENT_SCHEMA_EPOCH) {
    throw new DatabaseCompatibilityError(
      'unsupported-old',
      `Database epoch ${state.epoch} is unsupported; this build supports legacy epoch ${OLDEST_SUPPORTED_SCHEMA_EPOCH} and stamped epoch ${CURRENT_SCHEMA_EPOCH}`,
      state,
    )
  }
  if (state.revision > headRevision) {
    throw new DatabaseCompatibilityError(
      'newer',
      `Database revision ${state.revision} is newer than this build's revision ${headRevision}`,
      state,
    )
  }
  if (state.revision < CURRENT_EPOCH_BASELINE_REVISION) {
    throw new DatabaseCompatibilityError(
      'damaged',
      `Database revision ${state.revision} predates epoch ${CURRENT_SCHEMA_EPOCH}`,
      state,
    )
  }

  const schema = new SqliteSchema(db)
  if (state.revision === headRevision) verifyCurrentSchema(schema)
  ensureTrackingTables(db)
  const activeRows = readApplied(db).filter((row) => row.id > CURRENT_EPOCH_BASELINE_REVISION)
  validateActiveMigrationState(activeRows, migrations, state.revision)

  for (const migration of migrations) {
    if (migration.id <= state.revision) continue
    executeMigration(db, schema, migration, appVersion, true)
    newlyApplied.push(migration.id)
  }

  const violations = db.pragma('foreign_key_check') as unknown[]
  if (violations.length > 0) throw new Error(`Foreign-key check failed after migrations (${violations.length} violation(s))`)
  verifyCurrentSchema(schema)
  return { applied: newlyApplied }
}
