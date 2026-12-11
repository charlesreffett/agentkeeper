#!/usr/bin/env node
// Scaffolds the next active migration and keeps the revision constant,
// registry, and lockfile in step.
//
//   pnpm db:new-migration <kebab-case-name>
import fs from 'node:fs'
import path from 'node:path'
import {
  camel,
  dbDirectory,
  fail,
  hasFixture,
  paths,
  readArrayModule,
  readSchemaConstants,
  setConstant,
  writeArrayModule,
} from './shared.mjs'

const name = process.argv[2]
if (!name || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) {
  fail('Usage: pnpm db:new-migration <kebab-case-name>, for example add-session-tags')
}

const constants = readSchemaConstants()
const registry = readArrayModule(paths.registry, 'coreMigrations')
const id = constants.revision + 1

if (registry.entries.length >= constants.maxActive) {
  fail(`The active window already holds ${constants.maxActive} migrations. Run \`pnpm db:cut-epoch\` before adding migration ${id}.`)
}
if (!hasFixture(constants.epoch, constants.revision)) {
  fail(
    `No fixture covers epoch ${constants.epoch} revision ${constants.revision}, the revision users will upgrade from.\n`
    + 'Build it from merged code first: `pnpm db:fixture origin/main` (origin/main must be at that revision).',
  )
}

const file = `${String(id).padStart(3, '0')}_${name.replaceAll('-', '_')}.ts`
const filePath = path.join(dbDirectory, 'core-migrations', file)
if (fs.existsSync(filePath)) fail(`${file} already exists`)
const identifier = camel(name)

fs.writeFileSync(filePath, `import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = \`
TODO: list every table, column, index, and data transformation this migration makes
\`

export default defineMigration({
  id: ${id},
  name: '${name}',
  revision: 1,
  checksumSource,
  up(schema) {
    // Apply the same change to currentSchemaSql in current-schema.ts.
    void schema
    throw new Error('Migration ${id} (${name}) is not implemented')
  },
})
`)

writeArrayModule(paths.registry, 'coreMigrations', registry, [...registry.entries, identifier], [
  { name: identifier, from: `./${file.replace(/\.ts$/, '')}` },
])
fs.writeFileSync(paths.currentSchema, setConstant(constants.source, 'CURRENT_SCHEMA_REVISION', id))

console.log(`Created core-migrations/${file} as revision ${id}.

Next steps (\`pnpm db:check\` fails until all are done):
  1. Implement up() and replace the TODO checksumSource with a description of the change.
  2. Make the same change to currentSchemaSql in core-migrations/current-schema.ts.
  3. Update schema.ts (Drizzle) and verify.ts if queries depend on the change.
  4. Run \`pnpm db:lock\` and commit migrations.lock.json.
  5. Run \`pnpm db:check\`.`)
