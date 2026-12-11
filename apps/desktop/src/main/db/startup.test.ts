import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CURRENT_SCHEMA_EPOCH,
  MAX_ACTIVE_MIGRATIONS,
  OLDEST_SUPPORTED_SCHEMA_EPOCH,
  SUPPORTED_PREVIOUS_EPOCHS,
} from './core-migrations/current-schema'
import { coreMigrations } from './core-migrations/registry'
import { DatabaseCompatibilityError, runCoreMigrations } from './core-migrations/runner'
import { EpochSwapRecoveryError, epochSwapJournalPath } from './epoch-upgrades/swap-journal'
import { initDb } from './index'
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

async function startupError(directory: string): Promise<unknown> {
  try {
    await initDb(directory, 'test')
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

  it.each([
    ['newer epoch', CURRENT_SCHEMA_EPOCH + 1, 8, 'newer'],
    ['newer revision', CURRENT_SCHEMA_EPOCH, 99, 'newer'],
    ['older stamped epoch', CURRENT_SCHEMA_EPOCH - 1, 8, 'unsupported-old'],
  ] as const)('leaves a %s database byte-for-byte untouched', async (_label, epoch, revision, reason) => {
    const directory = userDataDirectory()
    const file = createStampedDatabase(directory, epoch, revision)
    const before = sha256(file)

    const error = await startupError(directory)

    expect(error).toBeInstanceOf(DatabaseCompatibilityError)
    expect((error as DatabaseCompatibilityError).reason).toBe(reason)
    expect((error as DatabaseCompatibilityError).detected).toEqual({ epoch, revision })
    expect(sha256(file)).toBe(before)
    expect(fs.existsSync(path.join(directory, 'backups'))).toBe(false)
  })

  it('classifies metadata that disagrees with the journal as damaged', async () => {
    const directory = userDataDirectory()
    createStampedDatabase(directory, CURRENT_SCHEMA_EPOCH, 7)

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

  it('leaves unrelated startup errors to the generic handler', () => {
    expect(describeDatabaseStartupFailure(new Error('boom'), '/data')).toBeNull()
  })
})
