import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { applicationSchemaFingerprint } from '../core-migrations/fingerprint'

export type EpochSwapPhase = 'prepared' | 'source-moved' | 'published'

export interface EpochSwapJournal {
  readonly version: 1
  readonly source: string
  readonly target: string
  readonly rollback: string
  readonly phase: EpochSwapPhase
  readonly targetEpoch: number
  readonly targetRevision: number
  readonly targetSchemaDigest: string
}

export interface EpochSwapRequest {
  readonly sourcePath: string
  readonly targetPath: string
  readonly rollbackPath: string
  readonly targetEpoch: number
  readonly targetRevision: number
  readonly targetSchemaDigest: string
}

export type EpochSwapRecovery = 'none' | 'published' | 'restored'

export class EpochSwapRecoveryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EpochSwapRecoveryError'
  }
}

export function epochSwapJournalPath(sourcePath: string): string {
  return `${sourcePath}.epoch-swap.json`
}

function fsyncDirectory(directory: string): void {
  // Windows does not expose directory handles that Node can fsync. The marker
  // file itself is still fsynced before every MoveFileEx-backed rename.
  if (process.platform === 'win32') return
  const fd = fs.openSync(directory, 'r')
  try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}

function unlinkIfPresent(file: string): void {
  try {
    fs.unlinkSync(file)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
  }
}

function atomicWriteJson(file: string, value: unknown): void {
  const temporary = `${file}.tmp-${process.pid}-${crypto.randomUUID()}`
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600)
    try {
      fs.writeFileSync(fd, `${JSON.stringify(value)}\n`, 'utf8')
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(temporary, file)
    fsyncDirectory(path.dirname(file))
  } catch (error) {
    unlinkIfPresent(temporary)
    throw error
  }
}

function assertFileName(value: unknown, field: string): asserts value is string {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value === '.'
    || value === '..'
    || /[\\/]/.test(value)
    || path.basename(value) !== value
  ) {
    throw new EpochSwapRecoveryError(`Invalid ${field} path in epoch swap journal`)
  }
}

function parseJournal(value: unknown): EpochSwapJournal {
  if (!value || typeof value !== 'object') throw new EpochSwapRecoveryError('Epoch swap journal is not an object')
  const row = value as Record<string, unknown>
  assertFileName(row.source, 'source')
  assertFileName(row.target, 'target')
  assertFileName(row.rollback, 'rollback')
  if (new Set([row.source, row.target, row.rollback]).size !== 3) {
    throw new EpochSwapRecoveryError('Epoch swap source, target, and rollback names must be distinct')
  }
  if (row.version !== 1) throw new EpochSwapRecoveryError(`Unsupported epoch swap journal version ${String(row.version)}`)
  if (row.phase !== 'prepared' && row.phase !== 'source-moved' && row.phase !== 'published') {
    throw new EpochSwapRecoveryError(`Invalid epoch swap phase ${String(row.phase)}`)
  }
  if (!Number.isSafeInteger(row.targetEpoch) || (row.targetEpoch as number) < 0) {
    throw new EpochSwapRecoveryError('Invalid target epoch in epoch swap journal')
  }
  if (!Number.isSafeInteger(row.targetRevision) || (row.targetRevision as number) < 0) {
    throw new EpochSwapRecoveryError('Invalid target revision in epoch swap journal')
  }
  if (typeof row.targetSchemaDigest !== 'string' || !/^[a-f0-9]{64}$/.test(row.targetSchemaDigest)) {
    throw new EpochSwapRecoveryError('Invalid schema digest in epoch swap journal')
  }
  return row as unknown as EpochSwapJournal
}

export function readEpochSwapJournal(sourcePath: string): EpochSwapJournal | null {
  const file = epochSwapJournalPath(sourcePath)
  if (!fs.existsSync(file)) return null
  try {
    return parseJournal(JSON.parse(fs.readFileSync(file, 'utf8')) as unknown)
  } catch (error) {
    if (error instanceof EpochSwapRecoveryError) throw error
    throw new EpochSwapRecoveryError(`Cannot read epoch swap journal '${file}': ${error instanceof Error ? error.message : String(error)}`)
  }
}

export function writeEpochSwapJournal(sourcePath: string, journal: EpochSwapJournal): void {
  atomicWriteJson(epochSwapJournalPath(sourcePath), journal)
}

function pathsFor(sourcePath: string, journal: EpochSwapJournal) {
  const directory = path.dirname(sourcePath)
  if (path.basename(sourcePath) !== journal.source) {
    throw new EpochSwapRecoveryError(`Epoch swap journal source '${journal.source}' does not match '${path.basename(sourcePath)}'`)
  }
  return {
    directory,
    source: path.join(directory, journal.source),
    target: path.join(directory, journal.target),
    rollback: path.join(directory, journal.rollback),
    marker: epochSwapJournalPath(sourcePath),
  }
}

function checkpointAndRemoveSidecars(databasePath: string): void {
  if (!fs.existsSync(databasePath)) return
  const db = new Database(databasePath)
  try { db.pragma('wal_checkpoint(TRUNCATE)') } finally { db.close() }
  unlinkIfPresent(`${databasePath}-wal`)
  unlinkIfPresent(`${databasePath}-shm`)
}

export function epochSchemaDigest(db: Database.Database): string {
  return crypto.createHash('sha256').update(applicationSchemaFingerprint(db)).digest('hex')
}

function validateSqliteFile(databasePath: string, journal?: EpochSwapJournal): void {
  if (!fs.existsSync(databasePath)) throw new Error(`Database file does not exist: ${databasePath}`)
  const db = new Database(databasePath, { readonly: true, fileMustExist: true })
  try {
    const integrity = db.pragma('integrity_check') as Array<{ integrity_check: string }>
    if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok') {
      throw new Error(`Integrity check failed for '${databasePath}'`)
    }
    const violations = db.pragma('foreign_key_check') as unknown[]
    if (violations.length > 0) throw new Error(`Foreign-key check failed for '${databasePath}'`)
    if (journal) {
      const state = db.prepare('SELECT epoch, revision FROM app_schema WHERE singleton = 1').get() as
        | { epoch: number; revision: number }
        | undefined
      if (!state || state.epoch !== journal.targetEpoch || state.revision !== journal.targetRevision) {
        throw new Error(`Published database metadata does not match epoch ${journal.targetEpoch} revision ${journal.targetRevision}`)
      }
      if (epochSchemaDigest(db) !== journal.targetSchemaDigest) {
        throw new Error('Published database schema fingerprint does not match the validated target')
      }
    }
  } finally {
    db.close()
  }
}

function updatePhase(sourcePath: string, journal: EpochSwapJournal, phase: EpochSwapPhase): EpochSwapJournal {
  const updated = { ...journal, phase }
  writeEpochSwapJournal(sourcePath, updated)
  return updated
}

function removeMarker(paths: ReturnType<typeof pathsFor>): void {
  unlinkIfPresent(paths.marker)
  fsyncDirectory(paths.directory)
}

function finishRestoredSource(paths: ReturnType<typeof pathsFor>): EpochSwapRecovery {
  validateSqliteFile(paths.source)
  removeMarker(paths)
  console.warn(`[db-migration] restored rollback database; rejected target preserved at '${paths.target}'`)
  return 'restored'
}

function restorePublishedSource(journal: EpochSwapJournal, paths: ReturnType<typeof pathsFor>): EpochSwapRecovery {
  if (fs.existsSync(paths.target)) {
    throw new EpochSwapRecoveryError(`Cannot preserve invalid published database because '${paths.target}' already exists`)
  }
  checkpointAndRemoveSidecars(paths.source)
  checkpointAndRemoveSidecars(paths.rollback)
  fs.renameSync(paths.source, paths.target)
  fs.renameSync(paths.rollback, paths.source)
  fsyncDirectory(paths.directory)
  console.warn(`[db-migration] target epoch=${journal.targetEpoch} revision=${journal.targetRevision} failed validation`)
  return finishRestoredSource(paths)
}

export function recoverEpochSwap(sourcePath: string): EpochSwapRecovery {
  let journal = readEpochSwapJournal(sourcePath)
  if (!journal) return 'none'
  const paths = pathsFor(sourcePath, journal)
  const existence = () => ({
    source: fs.existsSync(paths.source),
    target: fs.existsSync(paths.target),
    rollback: fs.existsSync(paths.rollback),
  })

  console.info(`[db-migration] recovering epoch swap phase=${journal.phase}`)
  if (journal.phase === 'prepared') {
    const files = existence()
    if (files.source && files.target && !files.rollback) {
      try {
        validateSqliteFile(paths.target, journal)
      } catch {
        removeMarker(paths)
        console.warn('[db-migration] rejected prepared epoch target; source remains active')
        return 'restored'
      }
      checkpointAndRemoveSidecars(paths.source)
      checkpointAndRemoveSidecars(paths.target)
      fs.renameSync(paths.source, paths.rollback)
      fsyncDirectory(paths.directory)
      journal = updatePhase(sourcePath, journal, 'source-moved')
    } else if (!files.source && files.target && files.rollback) {
      journal = updatePhase(sourcePath, journal, 'source-moved')
    } else {
      throw new EpochSwapRecoveryError(`Unexpected files for prepared epoch swap: ${JSON.stringify(files)}; preserved source='${paths.source}', target='${paths.target}', rollback='${paths.rollback}'`)
    }
  }

  if (journal.phase === 'source-moved') {
    const files = existence()
    if (!files.source && files.target && files.rollback) {
      try {
        validateSqliteFile(paths.target, journal)
      } catch {
        checkpointAndRemoveSidecars(paths.rollback)
        fs.renameSync(paths.rollback, paths.source)
        fsyncDirectory(paths.directory)
        return finishRestoredSource(paths)
      }
      checkpointAndRemoveSidecars(paths.target)
      fs.renameSync(paths.target, paths.source)
      fsyncDirectory(paths.directory)
      journal = updatePhase(sourcePath, journal, 'published')
    } else if (files.source && !files.target && files.rollback) {
      journal = updatePhase(sourcePath, journal, 'published')
    } else {
      throw new EpochSwapRecoveryError(`Unexpected files for source-moved epoch swap: ${JSON.stringify(files)}; preserved source='${paths.source}', target='${paths.target}', rollback='${paths.rollback}'`)
    }
  }

  const files = existence()
  if (!files.source && files.target && files.rollback) {
    checkpointAndRemoveSidecars(paths.rollback)
    fs.renameSync(paths.rollback, paths.source)
    fsyncDirectory(paths.directory)
    return finishRestoredSource(paths)
  }
  if (files.source && files.target && !files.rollback) {
    return finishRestoredSource(paths)
  }
  if (!(files.source && !files.target && files.rollback)) {
    throw new EpochSwapRecoveryError(`Unexpected files for published epoch swap: ${JSON.stringify(files)}; preserved source='${paths.source}', target='${paths.target}', rollback='${paths.rollback}'`)
  }
  try {
    validateSqliteFile(paths.source, journal)
  } catch {
    return restorePublishedSource(journal, paths)
  }
  removeMarker(paths)
  console.info(`[db-migration] epoch swap published epoch=${journal.targetEpoch} revision=${journal.targetRevision}`)
  return 'published'
}

export function publishEpochSwap(request: EpochSwapRequest): string {
  const directory = path.dirname(request.sourcePath)
  if (path.dirname(request.targetPath) !== directory || path.dirname(request.rollbackPath) !== directory) {
    throw new Error('Epoch swap source, target, and rollback must share one directory')
  }
  const journal: EpochSwapJournal = {
    version: 1,
    source: path.basename(request.sourcePath),
    target: path.basename(request.targetPath),
    rollback: path.basename(request.rollbackPath),
    phase: 'prepared',
    targetEpoch: request.targetEpoch,
    targetRevision: request.targetRevision,
    targetSchemaDigest: request.targetSchemaDigest,
  }
  if (new Set([journal.source, journal.target, journal.rollback]).size !== 3) {
    throw new Error('Epoch swap source, target, and rollback paths must be distinct')
  }
  pathsFor(request.sourcePath, journal)
  if (!fs.existsSync(request.sourcePath) || !fs.existsSync(request.targetPath)) {
    throw new Error('Epoch swap requires existing source and target database files')
  }
  if (fs.existsSync(request.rollbackPath) || fs.existsSync(epochSwapJournalPath(request.sourcePath))) {
    throw new Error('Epoch swap rollback or journal path already exists')
  }
  validateSqliteFile(request.targetPath, journal)
  checkpointAndRemoveSidecars(request.sourcePath)
  checkpointAndRemoveSidecars(request.targetPath)
  writeEpochSwapJournal(request.sourcePath, journal)
  const result = recoverEpochSwap(request.sourcePath)
  if (result !== 'published') throw new Error(`Epoch swap did not publish target (${result})`)
  return request.rollbackPath
}
