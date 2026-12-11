import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import * as schema from './schema'
import { coreMigrations } from './core-migrations/registry'
import {
  DatabaseCompatibilityError,
  hasApplicationTables,
  hasPendingCoreMigrations,
  runCoreMigrations,
  type MigrationResult,
} from './core-migrations/runner'
import { SqliteSchema } from './core-migrations/Schema'
import { verifyCurrentSchema } from './core-migrations/verify'
import { recoverEpochSwap } from './epoch-upgrades/swap-journal'

export type AppDb = BetterSQLite3Database<typeof schema>

let _db: AppDb | null = null
let _sqlite: InstanceType<typeof Database> | null = null

async function backupBeforeMigration(sqlite: InstanceType<typeof Database>, userDataPath: string): Promise<void> {
  const backupDirectory = path.join(userDataPath, 'backups')
  fs.mkdirSync(backupDirectory, { recursive: true })
  const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')
  await sqlite.backup(path.join(backupDirectory, `agentkeeper-before-migration-${stamp}.db`))

  const backups = fs.readdirSync(backupDirectory)
    .filter((name) => name.startsWith('agentkeeper-before-migration-') && name.endsWith('.db'))
    .sort()
  for (const old of backups.slice(0, Math.max(0, backups.length - 5))) {
    fs.unlinkSync(path.join(backupDirectory, old))
  }
}

export async function initDb(userDataPath: string, appVersion = 'development'): Promise<void> {
  const databasePath = path.join(userDataPath, 'agentkeeper.db')
  const started = Date.now()
  try {
    const recovery = recoverEpochSwap(databasePath)
    if (recovery !== 'none') console.info(`[db-migration] startup swap recovery=${recovery}`)
    const sqlite = new Database(databasePath)
    try {
      sqlite.pragma('journal_mode = WAL')
      sqlite.pragma('foreign_keys = ON')
      sqlite.pragma('busy_timeout = 5000')

      if (hasApplicationTables(sqlite) && hasPendingCoreMigrations(sqlite, coreMigrations)) {
        await backupBeforeMigration(sqlite, userDataPath)
      }

      const result = runCoreMigrations(sqlite, coreMigrations, appVersion)
      verifyCurrentSchema(new SqliteSchema(sqlite))
      _sqlite = sqlite
      _db = drizzle(sqlite, { schema })
      console.info(`[db-migration] startup outcome=ok applied=${result.applied.length} durationMs=${Date.now() - started}`)
    } catch (error) {
      sqlite.close()
      throw error
    }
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
