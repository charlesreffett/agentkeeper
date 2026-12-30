import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import * as schema from './schema'
import { CURRENT_SCHEMA_EPOCH } from './core-migrations/current-schema'
import type { Migration } from './core-migrations/Migration'
import { coreMigrations } from './core-migrations/registry'
import {
  DatabaseCompatibilityError,
  hasApplicationTables,
  hasPendingCoreMigrations,
  readSchemaState,
  runCoreMigrations,
  upgradeUnstampedDatabase,
  type MigrationResult,
} from './core-migrations/runner'
import { SqliteSchema } from './core-migrations/Schema'
import { verifyCurrentSchema } from './core-migrations/verify'
import { epochBridges, type EpochBridge } from './epoch-upgrades/registry'
import { runEpochRebuild } from './epoch-upgrades/rebuild'
import { recoverEpochSwap } from './epoch-upgrades/swap-journal'

export type AppDb = BetterSQLite3Database<typeof schema>

let _db: AppDb | null = null
let _sqlite: InstanceType<typeof Database> | null = null

async function backupBeforeMigration(sqlite: InstanceType<typeof Database>, userDataPath: string): Promise<void> {
  const backupDirectory = path.join(userDataPath, 'backups')
  fs.mkdirSync(backupDirectory, { recursive: true })
  const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')
  const latest = `agentkeeper-before-migration-${stamp}.db`
  await sqlite.backup(path.join(backupDirectory, latest))

  const backups = fs.readdirSync(backupDirectory)
    .filter((name) => name !== latest && name.startsWith('agentkeeper-before-migration-') && name.endsWith('.db'))
    .sort()
  // Always retain the new recovery point, even when it alone exceeds the budget.
  backups.push(latest)
  let total = 0
  for (const [index, name] of backups.reverse().entries()) {
    const file = path.join(backupDirectory, name)
    total += fs.statSync(file).size
    if (index > 0 && (index >= 5 || total > 512 * 1024 * 1024)) fs.unlinkSync(file)
  }
}

function openConfigured(databasePath: string): InstanceType<typeof Database> {
  const fresh = !fs.existsSync(databasePath) || fs.statSync(databasePath).size === 0
  const sqlite = new Database(databasePath)
  try {
    if (fresh) sqlite.pragma('auto_vacuum = INCREMENTAL')
    sqlite.pragma('journal_mode = WAL')
    sqlite.pragma('foreign_keys = ON')
    sqlite.pragma('busy_timeout = 5000')
    return sqlite
  } catch (error) {
    sqlite.close()
    throw error
  }
}

export interface PrepareDatabaseOptions {
  readonly userDataPath: string
  readonly appVersion: string
  readonly migrations?: readonly Migration[]
  readonly bridges?: readonly EpochBridge[]
}

/**
 * Recovers interrupted swaps, crosses every packaged epoch bridge, runs the
 * active migrations, and returns a verified connection. Nothing else may open
 * the database until this returns.
 */
export async function prepareDatabase(options: PrepareDatabaseOptions): Promise<{
  sqlite: InstanceType<typeof Database>
  result: MigrationResult
}> {
  const databasePath = path.join(options.userDataPath, 'agentkeeper.db')
  const migrations = options.migrations ?? coreMigrations
  const bridges = options.bridges ?? epochBridges

  const recovery = recoverEpochSwap(databasePath)
  if (recovery !== 'none') console.info(`[db-migration] startup swap recovery=${recovery}`)

  let sqlite = openConfigured(databasePath)
  try {
    let backedUp = false
    const legacyApplied: number[] = []
    if (hasApplicationTables(sqlite) && !readSchemaState(sqlite)) {
      await backupBeforeMigration(sqlite, options.userDataPath)
      backedUp = true
      legacyApplied.push(...upgradeUnstampedDatabase(sqlite, options.appVersion))
    }
    for (;;) {
      const state = readSchemaState(sqlite)
      if (!state || state.epoch >= CURRENT_SCHEMA_EPOCH) break
      const bridge = bridges.find(({ upgrade }) => upgrade.fromEpoch === state.epoch)
      // Without a bridge the runner reports the database as below the floor.
      if (!bridge) break
      if (!backedUp) {
        await backupBeforeMigration(sqlite, options.userDataPath)
        backedUp = true
      }
      sqlite.pragma('wal_checkpoint(TRUNCATE)')
      sqlite.close()
      runEpochRebuild({
        sourcePath: databasePath,
        targetRevision: bridge.targetRevision,
        appVersion: options.appVersion,
        upgrade: bridge.upgrade,
        createTarget: bridge.createTarget,
      })
      sqlite = openConfigured(databasePath)
    }

    if (!backedUp && hasApplicationTables(sqlite) && hasPendingCoreMigrations(sqlite, migrations)) {
      await backupBeforeMigration(sqlite, options.userDataPath)
    }

    const active = runCoreMigrations(sqlite, migrations, options.appVersion)
    verifyCurrentSchema(new SqliteSchema(sqlite))
    return { sqlite, result: { applied: [...legacyApplied, ...active.applied] } }
  } catch (error) {
    if (sqlite.open) sqlite.close()
    throw error
  }
}

export async function initDb(userDataPath: string, appVersion = 'development'): Promise<void> {
  const started = Date.now()
  try {
    const { sqlite, result } = await prepareDatabase({ userDataPath, appVersion })
    _sqlite = sqlite
    _db = drizzle(sqlite, { schema })
    console.info(`[db-migration] startup outcome=ok applied=${result.applied.length} durationMs=${Date.now() - started}`)
  } catch (error) {
    const reason = error instanceof DatabaseCompatibilityError ? error.reason : error instanceof Error ? error.name : 'unknown'
    console.error(`[db-migration] startup outcome=failed reason=${reason} durationMs=${Date.now() - started}`)
    throw error
  }
}

export function runMigrations(appVersion = 'development'): MigrationResult {
  if (!_sqlite) throw new Error('[db] not initialized')
  return runCoreMigrations(_sqlite, coreMigrations, appVersion)
}

export function getDb(): AppDb {
  if (!_db) throw new Error('[db] not initialized — call initDb first')
  return _db
}

export function getRawSqlite(): InstanceType<typeof Database> {
  if (!_sqlite) throw new Error('[db] not initialized — call initDb first')
  return _sqlite
}
