#!/usr/bin/env node
// Cuts the next schema checkpoint: freezes the current schema as the new
// epoch's checkpoint, retires the active migrations behind a rebuild bridge,
// and moves the support floor when the bridge window is full.
//
//   pnpm db:cut-epoch
//
// The generated bridge deliberately fails until its copy step is written, so
// the checkpoint cannot pass `pnpm db:check` half finished.
import fs from 'node:fs'
import path from 'node:path'
import {
  dbDirectory,
  fail,
  hasFixture,
  paths,
  readArrayModule,
  readSchemaConstants,
  removeImport,
  setConstant,
  writeArrayModule,
} from './shared.mjs'

const constants = readSchemaConstants()
const from = constants.epoch
const to = from + 1
const baseline = constants.revision
const registry = readArrayModule(paths.registry, 'coreMigrations')

if (registry.entries.length === 0) {
  fail(`Epoch ${from} has no active migrations since revision ${constants.baseline}; there is nothing to checkpoint.`)
}
for (let revision = constants.baseline; revision <= baseline; revision += 1) {
  if (!hasFixture(from, revision)) {
    fail(
      `No fixture covers epoch ${from} revision ${revision}. Every revision the bridge accepts needs one.\n`
      + 'Build missing fixtures from merged code with `pnpm db:fixture <commit-at-that-revision>`; '
      + `the revision ${baseline} fixture comes from \`pnpm db:fixture origin/main\` once this epoch's last migration is merged.`,
    )
  }
}

const schemaMatch = constants.source.match(/export const currentSchemaSql = `([\s\S]*?)`/)
if (!schemaMatch) fail('Cannot find currentSchemaSql in current-schema.ts')

const checkpointDirectory = path.join(dbDirectory, 'epoch-upgrades/checkpoints')
const checkpointFile = path.join(checkpointDirectory, `epoch-${to}.ts`)
const bridgeFile = path.join(dbDirectory, `epoch-upgrades/epoch-${from}-to-${to}.ts`)
for (const file of [checkpointFile, bridgeFile]) {
  if (fs.existsSync(file)) fail(`${path.relative(dbDirectory, file)} already exists`)
}
fs.mkdirSync(checkpointDirectory, { recursive: true })

fs.writeFileSync(checkpointFile, `import type Database from 'better-sqlite3'

// Frozen epoch ${to} checkpoint at revision ${baseline}. Never edit this file:
// the epoch ${from}->${to} bridge must keep producing exactly this schema, and
// the next bridge accepts it as input.
const checkpointSql = \`${schemaMatch[1]}\`

export const EPOCH_${to}_BASELINE_REVISION = ${baseline}

export function createEpoch${to}Checkpoint(db: Database.Database, appVersion: string): void {
  db.transaction(() => {
    db.exec(checkpointSql)
    db.exec(\`
      CREATE TABLE app_migrations (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        app_version TEXT
      );
      CREATE TABLE app_schema (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        epoch INTEGER NOT NULL,
        revision INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        app_version TEXT
      );
    \`)
    db.prepare('INSERT INTO app_schema (singleton, epoch, revision, updated_at, app_version) VALUES (1, ${to}, ${baseline}, ?, ?)')
      .run(Date.now(), appVersion)
  })()
}
`)

const sourceRevisions = Array.from({ length: baseline - constants.baseline + 1 }, (_, index) => constants.baseline + index)
const bridgeName = `epoch${from}To${to}`
fs.writeFileSync(bridgeFile, `import type Database from 'better-sqlite3'
import { createEpoch${to}Checkpoint, EPOCH_${to}_BASELINE_REVISION } from './checkpoints/epoch-${to}'
import type { EpochBridge } from './registry'

// Immutable once released. Every epoch ${from} revision a user can hold must be
// listed here and covered by a fixture; unknown shapes are rejected, never
// guessed.
const SOURCE_REVISIONS: readonly number[] = [${sourceRevisions.join(', ')}]

// Tables whose rows may be dropped and rebuilt instead of copied. Declare a
// table here only when its data is derivable, and say why.
const DISPOSABLE_TABLES: readonly string[] = []

interface SourceDescription {
  readonly revision: number
  readonly counts: Readonly<Record<string, number>>
}

function applicationTables(db: Database.Database): string[] {
  return (db.prepare(\`
    SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('app_migrations', 'app_schema')
  \`).all() as Array<{ name: string }>).map(({ name }) => name)
}

function rowCount(db: Database.Database, table: string): number {
  return (db.prepare(\`SELECT COUNT(*) AS count FROM "\${table}"\`).get() as { count: number }).count
}

export const ${bridgeName}: EpochBridge = {
  targetRevision: EPOCH_${to}_BASELINE_REVISION,
  createTarget: createEpoch${to}Checkpoint,
  upgrade: {
    fromEpoch: ${from},
    toEpoch: ${to},
    minimumRevision: ${constants.baseline},
    inspect(source): SourceDescription {
      const { revision } = source.prepare('SELECT revision FROM app_schema WHERE singleton = 1').get() as { revision: number }
      if (!SOURCE_REVISIONS.includes(revision)) {
        throw new Error(\`Epoch ${from} revision \${revision} is not a supported bridge source\`)
      }
      return {
        revision,
        counts: Object.fromEntries(applicationTables(source).map((table) => [table, rowCount(source, table)])),
      }
    },
    copy(source, target, description) {
      // TODO(cut-epoch): copy every table from each supported source revision
      // into the epoch ${to} checkpoint, applying the transformations made by
      // the retired migrations ${constants.baseline + 1}-${baseline}. Preserve primary keys,
      // timestamps, nullability, ordering, and externally referenced ids.
      void source
      void target
      void description
      throw new Error('The epoch ${from}->${to} bridge copy step is not implemented')
    },
    validate(_source, target, unknownDescription) {
      const description = unknownDescription as SourceDescription
      const targetTables = new Set(applicationTables(target))
      for (const [table, count] of Object.entries(description.counts)) {
        if (DISPOSABLE_TABLES.includes(table) || !targetTables.has(table)) continue
        const copied = rowCount(target, table)
        if (copied !== count) throw new Error(\`Bridge copied \${copied} of \${count} rows from \${table}\`)
      }
    },
  },
}
`)

for (const entry of registry.entries) {
  const importLine = registry.source.split('\n').find((line) => new RegExp(`^import ${entry} from '\\./(.+)'`).test(line))
  const file = importLine?.match(/from '\.\/(.+)'/)?.[1]
  if (file) fs.rmSync(path.join(dbDirectory, 'core-migrations', `${file}.ts`), { force: true })
  removeImport(paths.registry, entry)
}
writeArrayModule(paths.registry, 'coreMigrations', readArrayModule(paths.registry, 'coreMigrations'), [], [])

let schemaSource = constants.source
schemaSource = setConstant(schemaSource, 'CURRENT_SCHEMA_EPOCH', to)
schemaSource = setConstant(schemaSource, 'CURRENT_EPOCH_BASELINE_REVISION', baseline)
schemaSource = setConstant(schemaSource, 'CURRENT_SCHEMA_REVISION', baseline)
const oldest = Math.max(constants.oldestEpoch, to - constants.previousEpochs)
schemaSource = setConstant(schemaSource, 'OLDEST_SUPPORTED_SCHEMA_EPOCH', oldest)
fs.writeFileSync(paths.currentSchema, schemaSource)

const bridges = readArrayModule(paths.bridgeRegistry, 'epochBridges')
const dropped = []
const kept = bridges.entries.filter((entry) => {
  const match = entry.match(/^epoch(\d+)To\d+$/)
  if (match && Number(match[1]) < oldest) {
    dropped.push(entry)
    return false
  }
  return true
})
for (const entry of dropped) removeImport(paths.bridgeRegistry, entry)
writeArrayModule(paths.bridgeRegistry, 'epochBridges', readArrayModule(paths.bridgeRegistry, 'epochBridges'), [...kept, bridgeName], [
  { name: `{ ${bridgeName} }`, from: `./epoch-${from}-to-${to}` },
])

console.log(`Cut epoch ${to} at revision ${baseline}.

Created:
  epoch-upgrades/checkpoints/epoch-${to}.ts   frozen checkpoint schema
  epoch-upgrades/epoch-${from}-to-${to}.ts          bridge for epoch ${from} revisions ${sourceRevisions[0]}-${baseline}
Retired ${registry.entries.length} active migration(s) and reset the active registry.
${oldest > constants.oldestEpoch ? `
Support floor moved from epoch ${constants.oldestEpoch} to ${oldest}.${dropped.length ? ` Unregistered: ${dropped.join(', ')}.` : ''}
Before release, designate and publish the bridge release that still upgrades epoch ${oldest - 1} databases.
` : ''}
Next steps (\`pnpm db:check\` fails until all are done):
  1. Implement copy() in epoch-${from}-to-${to}.ts for every listed source revision and remove the TODO(cut-epoch) marker.
  2. Run \`pnpm db:lock\` and commit migrations.lock.json.
  3. Run \`pnpm db:check\`; every epoch ${from} fixture must cross the bridge with its rows intact.
  4. Follow the checkpoint checklist in docs/releasing.md.`)
