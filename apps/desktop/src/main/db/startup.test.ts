import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CURRENT_EPOCH_BASELINE_REVISION,
  CURRENT_SCHEMA_EPOCH,
  CURRENT_SCHEMA_REVISION,
  MAX_ACTIVE_MIGRATIONS,
  OLDEST_SUPPORTED_SCHEMA_EPOCH,
  SUPPORTED_PREVIOUS_EPOCHS,
} from './core-migrations/current-schema'
import { coreMigrations } from './core-migrations/registry'
import { DatabaseCompatibilityError, migrationChecksum, runCoreMigrations } from './core-migrations/runner'
import { EpochSwapRecoveryError, epochSwapJournalPath } from './epoch-upgrades/swap-journal'
import { createCurrentSchema } from './core-migrations/current-schema'
import { applicationSchemaFingerprint } from './core-migrations/fingerprint'
import type { EpochBridge } from './epoch-upgrades/registry'
import { initDb, prepareDatabase } from './index'
import { readFixtureSql } from './tooling/fixtures'
import { describeDatabaseStartupFailure } from './startup-errors'

const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

function userDataDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-startup-'))
  directories.push(directory)
  return directory
}

function createStampedDatabase(directory: string, epoch: number, revision: number): string {
  const file = path.join(directory, 'agentkeeper.db')
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  runCoreMigrations(db, coreMigrations, 'test')
  db.prepare('UPDATE app_schema SET epoch = ?, revision = ?').run(epoch, revision)
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.close()
  return file
}

function sha256(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function bootstrapFingerprint(): string {
  const db = new Database(':memory:')
  try {
    createCurrentSchema(db, 'test')
    return applicationSchemaFingerprint(db)
  } finally {
    db.close()
  }
}

async function startupError(directory: string, bridges?: readonly EpochBridge[]): Promise<unknown> {
  try {
    if (bridges) (await prepareDatabase({ userDataPath: directory, appVersion: 'test', bridges })).sqlite.close()
    else await initDb(directory, 'test')
  } catch (error) {
    return error
  }
  throw new Error('initDb unexpectedly succeeded')
}

describe('database startup compatibility', () => {
  it('keeps the embedded epoch range within the support policy', () => {
    expect(CURRENT_SCHEMA_EPOCH - OLDEST_SUPPORTED_SCHEMA_EPOCH).toBeLessThanOrEqual(SUPPORTED_PREVIOUS_EPOCHS)
    expect(coreMigrations.length).toBeLessThanOrEqual(MAX_ACTIVE_MIGRATIONS)
  })

  // An older epoch without a packaged bridge is below the support floor.
  it.each([
    ['newer epoch', CURRENT_SCHEMA_EPOCH + 1, CURRENT_SCHEMA_REVISION, 'newer', undefined],
    ['newer revision', CURRENT_SCHEMA_EPOCH, CURRENT_SCHEMA_REVISION + 1, 'newer', undefined],
    ['unbridged older epoch', CURRENT_SCHEMA_EPOCH - 1, CURRENT_EPOCH_BASELINE_REVISION, 'unsupported-old', []],
  ] as const)('leaves a %s database byte-for-byte untouched', async (_label, epoch, revision, reason, bridges) => {
    const directory = userDataDirectory()
    const file = createStampedDatabase(directory, epoch, revision)
    const before = sha256(file)

    const error = await startupError(directory, bridges)

    expect(error).toBeInstanceOf(DatabaseCompatibilityError)
    expect((error as DatabaseCompatibilityError).reason).toBe(reason)
    expect((error as DatabaseCompatibilityError).detected).toEqual({ epoch, revision })
    expect(sha256(file)).toBe(before)
    expect(fs.existsSync(path.join(directory, 'backups'))).toBe(false)
  })

  it('classifies metadata that disagrees with the journal as damaged', async () => {
    const directory = userDataDirectory()
    createStampedDatabase(directory, CURRENT_SCHEMA_EPOCH, CURRENT_EPOCH_BASELINE_REVISION - 1)

    const error = await startupError(directory)

    expect((error as DatabaseCompatibilityError).reason).toBe('damaged')
  })

  it('describes a newer database without suggesting repair', () => {
    const failure = describeDatabaseStartupFailure(
      new DatabaseCompatibilityError('newer', 'newer', { epoch: 2, revision: 40 }),
      '/data',
    )

    expect(failure?.title).toContain('newer version')
    expect(failure?.detail).toContain('epoch 2, revision 40')
    expect(failure?.detail).toContain('was not modified')
  })

  it('directs an unsupported old database to the bridge release', () => {
    const failure = describeDatabaseStartupFailure(
      new DatabaseCompatibilityError('unsupported-old', 'old', { epoch: 0, revision: 3 }),
      '/data',
    )

    expect(failure?.detail).toContain('bridge release')
  })

  it('points divergent history at the backup directory', () => {
    const failure = describeDatabaseStartupFailure(
      new DatabaseCompatibilityError('divergent-history', 'Applied migration 3 no longer matches'),
      '/data',
    )

    expect(failure?.detail).toContain('Applied migration 3 no longer matches')
    expect(failure?.detail).toContain(path.join('/data', 'backups'))
  })

  it('reports an unrecoverable swap with its preserved files', async () => {
    const directory = userDataDirectory()
    const file = path.join(directory, 'agentkeeper.db')
    fs.writeFileSync(epochSwapJournalPath(file), '{"version":99}')

    const error = await startupError(directory)
    const failure = describeDatabaseStartupFailure(error, directory)

    expect(error).toBeInstanceOf(EpochSwapRecoveryError)
    expect(failure?.title).toContain('could not finish a database upgrade')
    expect(fs.existsSync(file)).toBe(false)
  })

  it('creates a fresh database on disk at the current checkpoint without a backup', async () => {
    const directory = userDataDirectory()

    const { sqlite, result } = await prepareDatabase({ userDataPath: directory, appVersion: 'test' })
    try {
      expect(result.applied).toEqual([])
      expect(sqlite.prepare('SELECT epoch, revision FROM app_schema').get()).toEqual({ epoch: CURRENT_SCHEMA_EPOCH, revision: CURRENT_SCHEMA_REVISION })
      expect(sqlite.pragma('journal_mode', { simple: true })).toBe('wal')
      expect(applicationSchemaFingerprint(sqlite)).toBe(bootstrapFingerprint())
    } finally {
      sqlite.close()
    }
    expect(fs.existsSync(path.join(directory, 'backups'))).toBe(false)
  })

  it('preserves the new backup even if an oversized older backup has a future timestamp', async () => {
    const directory = userDataDirectory()
    const backups = path.join(directory, 'backups')
    fs.mkdirSync(backups)
    const oversized = path.join(backups, 'agentkeeper-before-migration-2999-01-01.db')
    fs.writeFileSync(oversized, '')
    fs.truncateSync(oversized, 512 * 1024 * 1024)
    const fixture = new Database(path.join(directory, 'agentkeeper.db'))
    fixture.exec(readFixtureSql('epoch-0/revision-3.sql'))
    fixture.close()
    const { sqlite } = await prepareDatabase({ userDataPath: directory, appVersion: 'test' })
    sqlite.close()
    expect(fs.existsSync(oversized)).toBe(false)
    expect(fs.readdirSync(backups)).toHaveLength(1)
  })

  it('backs up a released database on disk before upgrading it and keeps five backups', async () => {
    const directory = userDataDirectory()
    const backups = path.join(directory, 'backups')
    fs.mkdirSync(backups)
    for (let index = 0; index < 6; index += 1) {
      fs.writeFileSync(path.join(backups, `agentkeeper-before-migration-2000-01-0${index}.db`), '')
    }
    const file = path.join(directory, 'agentkeeper.db')
    const fixture = new Database(file)
    fixture.exec(readFixtureSql('epoch-0/revision-3.sql'))
    fixture.close()

    const { sqlite, result } = await prepareDatabase({ userDataPath: directory, appVersion: 'test' })
    sqlite.close()

    expect(result.applied).toEqual([4, 5, 6, 7, 8, ...coreMigrations.map(({ id }) => id)])
    const retained = fs.readdirSync(backups).sort()
    expect(retained).toHaveLength(5)
    const newest = new Database(path.join(backups, retained.at(-1)!), { readonly: true })
    try {
      expect(newest.prepare('SELECT MAX(id) AS id FROM app_migrations').get()).toEqual({ id: 3 })
    } finally {
      newest.close()
    }
  })

  it('crosses a packaged epoch bridge by rebuild before running active migrations', async () => {
    const directory = userDataDirectory()
    const file = createStampedDatabase(directory, CURRENT_SCHEMA_EPOCH - 1, 8)
    const seed = new Database(file)
    seed.prepare("INSERT INTO app_state (key, value) VALUES ('kept', 'yes')").run()
    seed.close()
    const bridge: EpochBridge = {
      targetRevision: CURRENT_SCHEMA_REVISION,
      createTarget: (target, appVersion) => createCurrentSchema(target, appVersion, {
        revision: CURRENT_SCHEMA_REVISION,
        snapshotMigrations: coreMigrations.map((migration) => ({
          id: migration.id,
          name: migration.name,
          checksum: migrationChecksum(migration),
        })),
      }),
      upgrade: {
        fromEpoch: CURRENT_SCHEMA_EPOCH - 1,
        toEpoch: CURRENT_SCHEMA_EPOCH,
        minimumRevision: 8,
        inspect: (source) => source.prepare('SELECT key, value FROM app_state').all(),
        copy(source, target) {
          const insert = target.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)')
          for (const row of source.prepare('SELECT key, value FROM app_state').all() as Array<{ key: string; value: string }>) {
            insert.run(row.key, row.value)
          }
        },
        validate(_source, target, description) {
          expect(target.prepare('SELECT key, value FROM app_state').all()).toEqual(description)
        },
      },
    }

    const { sqlite } = await prepareDatabase({ userDataPath: directory, appVersion: 'test', bridges: [bridge] })
    try {
      expect(sqlite.prepare('SELECT epoch, revision FROM app_schema').get()).toEqual({ epoch: CURRENT_SCHEMA_EPOCH, revision: CURRENT_SCHEMA_REVISION })
      expect(sqlite.prepare("SELECT value FROM app_state WHERE key = 'kept'").pluck().get()).toBe('yes')
    } finally {
      sqlite.close()
    }
    expect(fs.readdirSync(directory).some((name) => name.startsWith('agentkeeper.db.pre-epoch-'))).toBe(true)
    expect(fs.readdirSync(path.join(directory, 'backups'))).toHaveLength(1)
  })

  it('leaves unrelated startup errors to the generic handler', () => {
    expect(describeDatabaseStartupFailure(new Error('boom'), '/data')).toBeNull()
  })
})
