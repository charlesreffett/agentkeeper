import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  CURRENT_EPOCH_BASELINE_REVISION,
  CURRENT_SCHEMA_EPOCH,
  OLDEST_SUPPORTED_SCHEMA_EPOCH,
} from '../core-migrations/current-schema'
import { LEGACY_EPOCH_0_MANIFEST } from '../core-migrations/legacy-epoch-0-manifest'
import type { Migration } from '../core-migrations/Migration'
import { migrationChecksum } from '../core-migrations/runner'
import type { EpochBridge } from '../epoch-upgrades/registry'

export const DB_DIRECTORY = path.resolve(__dirname, '..')
export const LOCK_PATH = path.join(DB_DIRECTORY, 'migrations.lock.json')
export const GUIDE = 'docs/database-migrations.md'

export const LEGACY_BRIDGE_FILES = [
  'core-migrations/legacy-epoch-0.ts',
  'core-migrations/legacy-epoch-0-manifest.ts',
] as const

export interface LockedMigration {
  readonly id: number
  readonly name: string
  readonly epoch: number
  readonly checksum: string
  /** Absent for epoch-0 migrations, whose code lives in the legacy bridge. */
  readonly file?: string
  readonly sha256?: string
}

export interface LockedBridge {
  readonly fromEpoch: number
  readonly toEpoch: number
  readonly targetRevision: number
  readonly files: readonly string[]
  readonly sha256: string
}

export interface LockedCheckpoint {
  readonly epoch: number
  readonly baselineRevision: number
}

export interface MigrationLock {
  readonly version: 1
  readonly checkpoints: readonly LockedCheckpoint[]
  readonly migrations: readonly LockedMigration[]
  readonly bridges: readonly LockedBridge[]
}

export function migrationFile(migration: Pick<Migration, 'id' | 'name'>): string {
  return `core-migrations/${String(migration.id).padStart(3, '0')}_${migration.name.replaceAll('-', '_')}.ts`
}

export function bridgeFiles(fromEpoch: number, toEpoch: number): string[] {
  return fromEpoch === 0
    ? [...LEGACY_BRIDGE_FILES]
    : [`epoch-upgrades/epoch-${fromEpoch}-to-${toEpoch}.ts`, `epoch-upgrades/checkpoints/epoch-${toEpoch}.ts`]
}

export function hashFiles(files: readonly string[]): string {
  const hash = crypto.createHash('sha256')
  for (const file of files) {
    hash.update(`${file}\n`)
    hash.update(fs.readFileSync(path.join(DB_DIRECTORY, file)))
    hash.update('\n')
  }
  return hash.digest('hex')
}

export function readLock(): MigrationLock {
  return JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8')) as MigrationLock
}

export function writeLock(lock: MigrationLock): void {
  fs.writeFileSync(LOCK_PATH, `${JSON.stringify(lock, null, 2)}\n`)
}

/**
 * Builds the lock the current code implies. Entries for retired epochs are
 * carried over from `previous` because their source files no longer exist;
 * whether released entries changed is checked against release tags by
 * `pnpm db:check`, not here.
 */
export function expectedLock(
  previous: MigrationLock | null,
  activeMigrations: readonly Migration[],
  bridges: readonly EpochBridge[],
): MigrationLock {
  const retired = (previous?.migrations ?? []).filter((entry) => entry.epoch > 0 && entry.epoch < CURRENT_SCHEMA_EPOCH)
  const legacy: LockedMigration[] = LEGACY_EPOCH_0_MANIFEST.map((entry) => ({
    id: entry.id,
    name: entry.name,
    epoch: 0,
    checksum: entry.checksum,
  }))
  const active: LockedMigration[] = activeMigrations.map((migration) => {
    const file = migrationFile(migration)
    return {
      id: migration.id,
      name: migration.name,
      epoch: CURRENT_SCHEMA_EPOCH,
      checksum: migrationChecksum(migration),
      file,
      sha256: hashFiles([file]),
    }
  })

  const lockedBridges: LockedBridge[] = []
  if (OLDEST_SUPPORTED_SCHEMA_EPOCH === 0) {
    lockedBridges.push({
      fromEpoch: 0,
      toEpoch: 1,
      targetRevision: 8,
      files: [...LEGACY_BRIDGE_FILES],
      sha256: hashFiles(LEGACY_BRIDGE_FILES),
    })
  }
  for (const bridge of bridges) {
    const files = bridgeFiles(bridge.upgrade.fromEpoch, bridge.upgrade.toEpoch)
    lockedBridges.push({
      fromEpoch: bridge.upgrade.fromEpoch,
      toEpoch: bridge.upgrade.toEpoch,
      targetRevision: bridge.targetRevision,
      files,
      sha256: hashFiles(files),
    })
  }
  // Bridges dropped from the package stay recorded so their identity is
  // never reused for different code.
  for (const old of previous?.bridges ?? []) {
    if (!lockedBridges.some((bridge) => bridge.fromEpoch === old.fromEpoch)) lockedBridges.push(old)
  }
  lockedBridges.sort((left, right) => left.fromEpoch - right.fromEpoch)

  const checkpoints = [...(previous?.checkpoints ?? [])]
    .filter((checkpoint) => checkpoint.epoch !== CURRENT_SCHEMA_EPOCH)
  checkpoints.push({ epoch: CURRENT_SCHEMA_EPOCH, baselineRevision: CURRENT_EPOCH_BASELINE_REVISION })
  checkpoints.sort((left, right) => left.epoch - right.epoch)

  return {
    version: 1,
    checkpoints,
    migrations: [...legacy, ...retired, ...active].sort((left, right) => left.id - right.id),
    bridges: lockedBridges,
  }
}
