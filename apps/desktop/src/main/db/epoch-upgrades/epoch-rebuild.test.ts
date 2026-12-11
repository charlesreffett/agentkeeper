import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  inspectEpochRebuildPreconditions,
  pruneEpochRollbackDatabases,
  runEpochRebuild,
  type EpochRebuildOptions,
  type EpochUpgrade,
} from './rebuild'
import {
  epochSchemaDigest,
  epochSwapJournalPath,
  recoverEpochSwap,
  writeEpochSwapJournal,
  type EpochSwapJournal,
} from './swap-journal'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-epoch-'))
  temporaryDirectories.push(directory)
  return directory
}

function createFixture(file: string, epoch: number, revision: number, value: string): void {
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.exec(`
    CREATE TABLE app_schema (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      epoch INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      app_version TEXT
    );
    CREATE TABLE app_migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      app_version TEXT
    );
    CREATE TABLE items (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
  `)
  db.prepare('INSERT INTO app_schema VALUES (1, ?, ?, 1, ?)').run(epoch, revision, 'fixture')
  db.prepare('INSERT INTO items VALUES (1, ?)').run(value)
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.close()
}

function fixtureState(file: string): { epoch: number; revision: number; value: string } {
  const db = new Database(file, { readonly: true })
  try {
    return db.prepare(`
      SELECT s.epoch, s.revision, i.value
      FROM app_schema s CROSS JOIN items i
      WHERE s.singleton = 1 AND i.id = 1
    `).get() as { epoch: number; revision: number; value: string }
  } finally {
    db.close()
  }
}

function schemaDigest(file: string): string {
  const db = new Database(file, { readonly: true })
  try { return epochSchemaDigest(db) } finally { db.close() }
}

function journal(
  source: string,
  target: string,
  rollback: string,
  phase: EpochSwapJournal['phase'],
): EpochSwapJournal {
  return {
    version: 1,
    source: path.basename(source),
    target: path.basename(target),
    rollback: path.basename(rollback),
    phase,
    targetEpoch: 2,
    targetRevision: 9,
    targetSchemaDigest: schemaDigest(target),
  }
}

function fixturePaths() {
  const directory = temporaryDirectory()
  const source = path.join(directory, 'agentkeeper.db')
  const target = path.join(directory, 'agentkeeper.db.migrating-test')
  const rollback = path.join(directory, 'agentkeeper.db.pre-epoch-test')
  createFixture(source, 1, 8, 'source')
  createFixture(target, 2, 9, 'target')
  return { directory, source, target, rollback }
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

describe('recoverable epoch database swaps', () => {
  it('finishes a prepared swap and retains the rollback database', () => {
    const { source, target, rollback } = fixturePaths()
    writeEpochSwapJournal(source, journal(source, target, rollback, 'prepared'))
    fs.writeFileSync(`${source}-wal`, '')
    fs.writeFileSync(`${source}-shm`, '')

    expect(recoverEpochSwap(source)).toBe('published')
    expect(fixtureState(source)).toEqual({ epoch: 2, revision: 9, value: 'target' })
    expect(fixtureState(rollback)).toEqual({ epoch: 1, revision: 8, value: 'source' })
    expect(fs.existsSync(epochSwapJournalPath(source))).toBe(false)
  })

  it('recovers a crash after the source move but before the phase update', () => {
    const { source, target, rollback } = fixturePaths()
    const marker = journal(source, target, rollback, 'prepared')
    fs.renameSync(source, rollback)
    writeEpochSwapJournal(source, marker)

    expect(recoverEpochSwap(source)).toBe('published')
    expect(fixtureState(source).value).toBe('target')
    expect(fixtureState(rollback).value).toBe('source')
  })

  it('recovers a crash after publication but before the phase update', () => {
    const { source, target, rollback } = fixturePaths()
    const marker = journal(source, target, rollback, 'source-moved')
    fs.renameSync(source, rollback)
    fs.renameSync(target, source)
    writeEpochSwapJournal(source, marker)

    expect(recoverEpochSwap(source)).toBe('published')
    expect(fixtureState(source).value).toBe('target')
  })

  it('restores the rollback and preserves an invalid published target', () => {
    const { source, target, rollback } = fixturePaths()
    const marker = journal(source, target, rollback, 'published')
    fs.renameSync(source, rollback)
    fs.renameSync(target, source)
    const invalid = new Database(source)
    invalid.prepare('UPDATE app_schema SET epoch = 99').run()
    invalid.close()
    writeEpochSwapJournal(source, marker)

    expect(recoverEpochSwap(source)).toBe('restored')
    expect(fixtureState(source)).toEqual({ epoch: 1, revision: 8, value: 'source' })
    expect(fixtureState(target)).toEqual({ epoch: 99, revision: 9, value: 'target' })
    expect(fs.existsSync(epochSwapJournalPath(source))).toBe(false)
  })

  it('restores from source-moved when the target becomes invalid', () => {
    const { source, target, rollback } = fixturePaths()
    const marker = journal(source, target, rollback, 'source-moved')
    const invalid = new Database(target)
    invalid.prepare('UPDATE app_schema SET epoch = 99').run()
    invalid.close()
    fs.renameSync(source, rollback)
    writeEpochSwapJournal(source, marker)

    expect(recoverEpochSwap(source)).toBe('restored')
    expect(fixtureState(source).value).toBe('source')
    expect(fixtureState(target).epoch).toBe(99)
  })

  it('finishes a rollback interrupted between its two renames', () => {
    const { source, target, rollback } = fixturePaths()
    const marker = journal(source, target, rollback, 'published')
    fs.renameSync(source, rollback)
    fs.renameSync(target, source)
    const invalid = new Database(source)
    invalid.prepare('UPDATE app_schema SET epoch = 99').run()
    invalid.close()
    fs.renameSync(source, target)
    writeEpochSwapJournal(source, marker)

    expect(recoverEpochSwap(source)).toBe('restored')
    expect(fixtureState(source).value).toBe('source')
    expect(fixtureState(target).epoch).toBe(99)
  })

  it('fails closed on an unexpected file combination', () => {
    const { source, target, rollback } = fixturePaths()
    const marker = journal(source, target, rollback, 'prepared')
    fs.renameSync(target, rollback)
    writeEpochSwapJournal(source, marker)

    expect(() => recoverEpochSwap(source)).toThrow('Unexpected files')
    expect(fs.existsSync(source)).toBe(true)
    expect(fs.existsSync(rollback)).toBe(true)
    expect(fs.existsSync(epochSwapJournalPath(source))).toBe(true)
  })
})

describe('epoch rebuild engine', () => {
  function upgrade(): EpochUpgrade<{ count: number }> {
    return {
      fromEpoch: 1,
      toEpoch: 2,
      minimumRevision: 8,
      inspect(source) {
        return source.prepare('SELECT COUNT(*) AS count FROM items').get() as { count: number }
      },
      copy(source, target) {
        const rows = source.prepare('SELECT id, value FROM items ORDER BY id').all() as Array<{ id: number; value: string }>
        const insert = target.prepare('INSERT INTO items (id, value) VALUES (?, ?)')
        for (const row of rows) insert.run(row.id, row.value)
      },
      validate(_source, target, description) {
        expect(target.prepare('SELECT COUNT(*) AS count FROM items').get()).toEqual(description)
      },
    }
  }

  function createEpoch2(target: Database.Database): void {
    target.exec(`
      CREATE TABLE app_schema (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        epoch INTEGER NOT NULL,
        revision INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        app_version TEXT
      );
      CREATE TABLE app_migrations (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        app_version TEXT
      );
      CREATE TABLE items (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO app_schema VALUES (1, 2, 9, 1, 'test');
    `)
  }

  function options(sourcePath: string): EpochRebuildOptions<{ count: number }> {
    return {
      sourcePath,
      targetRevision: 9,
      appVersion: 'test',
      upgrade: upgrade(),
      createTarget: createEpoch2,
      minimumFreeBytes: 1,
      availableBytes: () => 1_000_000,
      id: 'test',
    }
  }

  it('rebuilds, validates, publishes, and retains the old database', () => {
    const directory = temporaryDirectory()
    const source = path.join(directory, 'agentkeeper.db')
    createFixture(source, 1, 8, 'preserved')

    const result = runEpochRebuild(options(source))

    expect(fixtureState(source)).toEqual({ epoch: 2, revision: 9, value: 'preserved' })
    expect(fixtureState(result.rollbackPath)).toEqual({ epoch: 1, revision: 8, value: 'preserved' })
    expect(fs.existsSync(epochSwapJournalPath(source))).toBe(false)
  })

  it('rejects insufficient disk space before inspecting or writing', () => {
    const directory = temporaryDirectory()
    const source = path.join(directory, 'agentkeeper.db')
    createFixture(source, 1, 8, 'source')
    const rebuild = { ...options(source), availableBytes: () => 0 }

    expect(() => inspectEpochRebuildPreconditions(rebuild)).toThrow('Insufficient disk space')
    expect(fs.readdirSync(directory)).toEqual(['agentkeeper.db'])
  })

  it('leaves the source active when adapter validation fails', () => {
    const directory = temporaryDirectory()
    const source = path.join(directory, 'agentkeeper.db')
    createFixture(source, 1, 8, 'source')
    const base = options(source)
    const rebuild = {
      ...base,
      upgrade: { ...base.upgrade, validate: () => { throw new Error('adapter rejected target') } },
    }

    expect(() => runEpochRebuild(rebuild)).toThrow('adapter rejected target')
    expect(fixtureState(source).value).toBe('source')
    expect(fs.existsSync(epochSwapJournalPath(source))).toBe(false)
  })

  it('retains only the five newest completed rollback databases', () => {
    const directory = temporaryDirectory()
    const source = path.join(directory, 'agentkeeper.db')
    for (let index = 0; index < 7; index += 1) {
      const rollback = `${source}.pre-epoch-${index}`
      createFixture(rollback, 1, 8, String(index))
      const timestamp = new Date(1_000 + index * 1_000)
      fs.utimesSync(rollback, timestamp, timestamp)
    }

    pruneEpochRollbackDatabases(source)

    expect(fs.readdirSync(directory).sort()).toEqual([
      'agentkeeper.db.pre-epoch-2',
      'agentkeeper.db.pre-epoch-3',
      'agentkeeper.db.pre-epoch-4',
      'agentkeeper.db.pre-epoch-5',
      'agentkeeper.db.pre-epoch-6',
    ])
  })
})
