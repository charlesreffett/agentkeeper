import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  epochSchemaDigest,
  epochSwapJournalPath,
  publishEpochSwap,
} from './swap-journal'

export interface EpochUpgrade<SourceDescription = unknown> {
  readonly fromEpoch: number
  readonly toEpoch: number
  readonly minimumRevision: number
  inspect(source: Database.Database): SourceDescription
  copy(
    source: Database.Database,
    target: Database.Database,
    description: SourceDescription,
  ): void
  validate(
    source: Database.Database,
    target: Database.Database,
    description: SourceDescription,
  ): void
}

export interface EpochRebuildOptions<SourceDescription> {
  readonly sourcePath: string
  readonly targetRevision: number
  readonly appVersion: string
  readonly upgrade: EpochUpgrade<SourceDescription>
  readonly createTarget: (target: Database.Database, appVersion: string) => void
  readonly minimumFreeBytes?: number
  readonly availableBytes?: (directory: string) => number
  readonly id?: string
}

export interface EpochRebuildResult {
  readonly sourcePath: string
  readonly rollbackPath: string
  readonly targetEpoch: number
  readonly targetRevision: number
}

export interface EpochRebuildPreconditions {
  readonly sourceSize: number
  readonly requiredFreeBytes: number
  readonly availableFreeBytes: number
}

export function pruneEpochRollbackDatabases(
  sourcePath: string,
  keep = 5,
  protectedRollbackPath?: string,
): void {
  if (!Number.isSafeInteger(keep) || keep < 1) throw new Error('Epoch rollback retention must be a positive integer')
  const directory = path.dirname(sourcePath)
  const prefix = `${path.basename(sourcePath)}.pre-epoch-`
  const rollbacks = fs.readdirSync(directory)
    .filter((name) => name.startsWith(prefix))
    .map((name) => ({
      name,
      modified: fs.statSync(path.join(directory, name)).mtimeMs,
      protected: path.join(directory, name) === protectedRollbackPath,
    }))
    .sort((left, right) => Number(right.protected) - Number(left.protected)
      || right.modified - left.modified
      || right.name.localeCompare(left.name))
  for (const rollback of rollbacks.slice(keep)) {
    const file = path.join(directory, rollback.name)
    fs.unlinkSync(file)
    for (const suffix of ['-wal', '-shm']) {
      try { fs.unlinkSync(`${file}${suffix}`) } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      }
    }
  }
}

function defaultAvailableBytes(directory: string): number {
  const stats = fs.statfsSync(directory, { bigint: true })
  return Number(stats.bavail * stats.bsize)
}

function safeId(value: string): string {
  if (!/^[a-zA-Z0-9-]+$/.test(value)) throw new Error('Epoch rebuild ID contains unsafe characters')
  return value
}

function assertIntegrity(db: Database.Database, label: string): void {
  const integrity = db.pragma('integrity_check') as Array<{ integrity_check: string }>
  if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok') {
    throw new Error(`${label} database failed integrity_check`)
  }
  const violations = db.pragma('foreign_key_check') as unknown[]
  if (violations.length > 0) throw new Error(`${label} database has ${violations.length} foreign-key violation(s)`)
}

export function inspectEpochRebuildPreconditions<SourceDescription>(
  options: EpochRebuildOptions<SourceDescription>,
): EpochRebuildPreconditions {
  const source = fs.statSync(options.sourcePath)
  if (!source.isFile()) throw new Error(`Epoch rebuild source is not a regular file: ${options.sourcePath}`)
  if (fs.existsSync(epochSwapJournalPath(options.sourcePath))) {
    throw new Error(`Epoch rebuild cannot start while a swap journal exists: ${epochSwapJournalPath(options.sourcePath)}`)
  }
  const requiredFreeBytes = options.minimumFreeBytes
    ?? Math.max(source.size * 2, 64 * 1024 * 1024)
  const availableFreeBytes = (options.availableBytes ?? defaultAvailableBytes)(path.dirname(options.sourcePath))
  if (availableFreeBytes < requiredFreeBytes) {
    throw new Error(`Insufficient disk space for epoch rebuild: need ${requiredFreeBytes} bytes, have ${availableFreeBytes}`)
  }
  return { sourceSize: source.size, requiredFreeBytes, availableFreeBytes }
}

export function runEpochRebuild<SourceDescription>(
  options: EpochRebuildOptions<SourceDescription>,
): EpochRebuildResult {
  const preconditions = inspectEpochRebuildPreconditions(options)
  const id = safeId(options.id ?? crypto.randomUUID())
  const targetPath = `${options.sourcePath}.migrating-${id}`
  const rollbackPath = `${options.sourcePath}.pre-epoch-${id}`
  if (fs.existsSync(targetPath) || fs.existsSync(rollbackPath)) {
    throw new Error(`Epoch rebuild target or rollback path already exists for ID '${id}'`)
  }
  console.info(
    `[db-migration] rebuilding epoch=${options.upgrade.fromEpoch}->${options.upgrade.toEpoch} revision=${options.targetRevision} sourceBytes=${preconditions.sourceSize}`,
  )

  const source = new Database(options.sourcePath, { fileMustExist: true })
  let target: Database.Database | null = null
  let targetSchemaDigest = ''
  try {
    source.pragma('foreign_keys = ON')
    assertIntegrity(source, 'Source')
    const state = source.prepare('SELECT epoch, revision FROM app_schema WHERE singleton = 1').get() as
      | { epoch: number; revision: number }
      | undefined
    if (!state || state.epoch !== options.upgrade.fromEpoch || state.revision < options.upgrade.minimumRevision) {
      throw new Error(
        `Epoch rebuild source must be epoch ${options.upgrade.fromEpoch} at revision ${options.upgrade.minimumRevision} or newer`,
      )
    }
    source.exec('BEGIN IMMEDIATE')
    try {
      const description = options.upgrade.inspect(source)
      const targetFd = fs.openSync(targetPath, 'wx', 0o600)
      fs.closeSync(targetFd)
      target = new Database(targetPath)
      target.pragma('foreign_keys = ON')
      options.createTarget(target, options.appVersion)
      targetSchemaDigest = epochSchemaDigest(target)
      target.transaction(() => options.upgrade.copy(source, target!, description))()
      options.upgrade.validate(source, target, description)
      assertIntegrity(target, 'Target')
      if (epochSchemaDigest(target) !== targetSchemaDigest) {
        throw new Error('Epoch adapter changed the checkpoint schema while copying data')
      }
      const targetState = target.prepare('SELECT epoch, revision FROM app_schema WHERE singleton = 1').get() as
        | { epoch: number; revision: number }
        | undefined
      if (
        !targetState
        || targetState.epoch !== options.upgrade.toEpoch
        || targetState.revision !== options.targetRevision
      ) {
        throw new Error(`Target metadata must be epoch ${options.upgrade.toEpoch} revision ${options.targetRevision}`)
      }
      source.exec('COMMIT')
    } catch (error) {
      if (source.inTransaction) source.exec('ROLLBACK')
      throw error
    }
    source.pragma('wal_checkpoint(TRUNCATE)')
    target.pragma('wal_checkpoint(TRUNCATE)')
  } finally {
    target?.close()
    source.close()
  }

  const publishedRollback = publishEpochSwap({
    sourcePath: options.sourcePath,
    targetPath,
    rollbackPath,
    targetEpoch: options.upgrade.toEpoch,
    targetRevision: options.targetRevision,
    targetSchemaDigest,
  })
  pruneEpochRollbackDatabases(options.sourcePath, 5, publishedRollback)
  console.info(`[db-migration] rebuild complete rollback='${publishedRollback}'`)
  return {
    sourcePath: options.sourcePath,
    rollbackPath: publishedRollback,
    targetEpoch: options.upgrade.toEpoch,
    targetRevision: options.targetRevision,
  }
}
