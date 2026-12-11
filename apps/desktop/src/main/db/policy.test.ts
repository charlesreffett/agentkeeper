import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CURRENT_EPOCH_BASELINE_REVISION,
  CURRENT_SCHEMA_EPOCH,
  CURRENT_SCHEMA_REVISION,
  MAX_ACTIVE_MIGRATIONS,
  OLDEST_SUPPORTED_SCHEMA_EPOCH,
  SUPPORTED_PREVIOUS_EPOCHS,
} from './core-migrations/current-schema'
import { coreMigrations } from './core-migrations/registry'
import { epochBridges } from './epoch-upgrades/registry'
import { readFixtureIndex } from './tooling/fixtures'
import {
  DB_DIRECTORY,
  GUIDE,
  LOCK_PATH,
  expectedLock,
  migrationFile,
  readLock,
  writeLock,
  type MigrationLock,
} from './tooling/lock'

// Every failure names the step that was skipped. Fix the code or run the
// command it names; do not weaken these assertions. See the guide.
function fail(message: string): never {
  throw new Error(`${message}\nSee ${GUIDE}.`)
}

const writing = process.env.AGENTKEEPER_DB_LOCK_WRITE === '1'

describe('database migration policy', () => {
  it('has a lockfile that matches the migration code', () => {
    const previous = fs.existsSync(LOCK_PATH) ? readLock() : null
    const expected = expectedLock(previous, coreMigrations, epochBridges)
    if (writing) {
      writeLock(expected)
      return
    }
    if (!previous) fail('migrations.lock.json is missing. Run `pnpm db:lock`.')
    const stale = JSON.stringify(previous) !== JSON.stringify(expected)
    if (stale) {
      const changed = expected.migrations
        .filter((entry) => JSON.stringify(entry) !== JSON.stringify(previous.migrations.find(({ id }) => id === entry.id)))
        .map(({ id, name }) => `${id} ${name}`)
      fail(
        `migrations.lock.json is out of date${changed.length ? ` for migrations: ${changed.join(', ')}` : ''}. `
        + 'Run `pnpm db:lock` and commit the result. `pnpm db:check` rejects changes to released entries.',
      )
    }
  })

  it('keeps the revision constants in step with the active registry', () => {
    const head = coreMigrations.at(-1)?.id ?? CURRENT_EPOCH_BASELINE_REVISION
    if (CURRENT_SCHEMA_REVISION !== head) {
      fail(`CURRENT_SCHEMA_REVISION is ${CURRENT_SCHEMA_REVISION} but the active registry ends at ${head}. Update current-schema.ts.`)
    }
    coreMigrations.forEach((migration, index) => {
      if (migration.id !== CURRENT_EPOCH_BASELINE_REVISION + index + 1) {
        fail(`Active migration ${migration.id} is out of sequence; expected ${CURRENT_EPOCH_BASELINE_REVISION + index + 1}.`)
      }
      if (/\bTODO\b/.test(migration.checksumSource)) {
        fail(`Migration ${migration.id} still has a TODO checksumSource. Describe the schema change it makes.`)
      }
    })
  })

  it('stays within the active migration window', () => {
    if (coreMigrations.length > MAX_ACTIVE_MIGRATIONS) {
      fail(`${coreMigrations.length} active migrations exceed the ${MAX_ACTIVE_MIGRATIONS}-migration window. Run \`pnpm db:cut-epoch\`.`)
    }
  })

  it('stores each active migration in its own registered file', () => {
    const directory = path.join(DB_DIRECTORY, 'core-migrations')
    const registered = new Set(coreMigrations.map(migrationFile))
    for (const migration of coreMigrations) {
      if (!fs.existsSync(path.join(DB_DIRECTORY, migrationFile(migration)))) {
        fail(`Migration ${migration.id} must live in ${migrationFile(migration)}.`)
      }
    }
    for (const file of fs.readdirSync(directory).filter((name) => /^\d{3}_.*\.ts$/.test(name))) {
      if (!registered.has(`core-migrations/${file}`)) {
        fail(`core-migrations/${file} is not in the active registry. Register it or delete it.`)
      }
    }
  })

  it('packages a bridge for every supported previous epoch and no more', () => {
    if (CURRENT_SCHEMA_EPOCH - OLDEST_SUPPORTED_SCHEMA_EPOCH > SUPPORTED_PREVIOUS_EPOCHS) {
      fail(
        `Epochs ${OLDEST_SUPPORTED_SCHEMA_EPOCH}-${CURRENT_SCHEMA_EPOCH - 1} exceed the ${SUPPORTED_PREVIOUS_EPOCHS}-epoch support window. `
        + 'Raise OLDEST_SUPPORTED_SCHEMA_EPOCH and designate a bridge release.',
      )
    }
    for (let epoch = Math.max(1, OLDEST_SUPPORTED_SCHEMA_EPOCH); epoch < CURRENT_SCHEMA_EPOCH; epoch += 1) {
      if (!epochBridges.some(({ upgrade }) => upgrade.fromEpoch === epoch && upgrade.toEpoch === epoch + 1)) {
        fail(`No packaged bridge upgrades epoch ${epoch} to ${epoch + 1}. Register it in epoch-upgrades/registry.ts.`)
      }
    }
    for (const bridge of epochBridges) {
      if (bridge.upgrade.fromEpoch < OLDEST_SUPPORTED_SCHEMA_EPOCH) {
        fail(`The epoch ${bridge.upgrade.fromEpoch} bridge is below the support floor. Remove it from the registry.`)
      }
    }
  })

  it('has no unfinished generated bridge', () => {
    for (const bridge of epochBridges) {
      const file = path.join(DB_DIRECTORY, `epoch-upgrades/epoch-${bridge.upgrade.fromEpoch}-to-${bridge.upgrade.toEpoch}.ts`)
      if (!fs.existsSync(file)) fail(`The epoch ${bridge.upgrade.fromEpoch} bridge must live in ${path.relative(DB_DIRECTORY, file)}.`)
      if (fs.readFileSync(file, 'utf8').includes('TODO(cut-epoch)')) {
        fail(`${path.relative(DB_DIRECTORY, file)} still has a TODO(cut-epoch) step. Implement it and remove the marker.`)
      }
    }
  })

  // Checks below read checkpoints from the lock the code implies, so a stale
  // lockfile is reported once above instead of cascading here.
  it('records a checkpoint baseline for every bridge target', () => {
    const lock: MigrationLock = expectedLock(readLock(), coreMigrations, epochBridges)
    for (const bridge of epochBridges) {
      const checkpoint = lock.checkpoints.find(({ epoch }) => epoch === bridge.upgrade.toEpoch)
      if (!checkpoint || checkpoint.baselineRevision !== bridge.targetRevision) {
        fail(`The epoch ${bridge.upgrade.fromEpoch}->${bridge.upgrade.toEpoch} bridge targets revision ${bridge.targetRevision}, which is not that epoch's recorded baseline.`)
      }
    }
  })

  it('has released fixtures spanning every supported previous epoch', () => {
    const fixtures = readFixtureIndex().fixtures
    const lock = expectedLock(readLock(), coreMigrations, epochBridges)
    for (let epoch = OLDEST_SUPPORTED_SCHEMA_EPOCH; epoch < CURRENT_SCHEMA_EPOCH; epoch += 1) {
      const first = epoch === 0 ? 1 : lock.checkpoints.find((checkpoint) => checkpoint.epoch === epoch)?.baselineRevision
      const last = lock.checkpoints.find((checkpoint) => checkpoint.epoch === epoch + 1)?.baselineRevision
      for (const revision of [first, last]) {
        if (revision === undefined || !fixtures.some((fixture) => fixture.epoch === epoch && fixture.revision === revision)) {
          fail(
            `No fixture covers epoch ${epoch} at revision ${revision ?? '?'}. `
            + 'Generate one from a build of that revision with `pnpm db:fixture <ref>`.',
          )
        }
      }
    }
    // Every revision a user can start from must be represented by merged
    // code: adding migration N requires the revision N-1 fixture.
    for (let revision = CURRENT_EPOCH_BASELINE_REVISION; revision < CURRENT_SCHEMA_REVISION; revision += 1) {
      if (!fixtures.some((fixture) => fixture.epoch === CURRENT_SCHEMA_EPOCH && fixture.revision === revision)) {
        fail(
          `No fixture covers epoch ${CURRENT_SCHEMA_EPOCH} revision ${revision}, a revision users can upgrade from. `
          + 'Build it from merged code with `pnpm db:fixture origin/main` before adding the next migration.',
        )
      }
    }
    for (const fixture of fixtures) {
      if (!/^(commit|release):\S+$/.test(fixture.source)) {
        fail(`Fixture ${fixture.file} must name the released code that produced it as commit:<sha> or release:<tag>.`)
      }
    }
  })
})
