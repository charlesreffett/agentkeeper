#!/usr/bin/env node
// Release-history checks for the desktop database that need git, followed by
// the database test suite. CI runs the checks with --no-tests before the full
// test suite; run it locally before pushing any schema change.
//
//   pnpm db:check [--no-tests]
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DB = 'apps/desktop/src/main/db'
const GUIDE = 'docs/database-migrations.md'
const failures = []

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const show = (ref, file) => {
  try { return git('show', `${ref}:${file}`) } catch { return null }
}
const isAncestor = (ref) => spawnSync('git', ['merge-base', '--is-ancestor', ref, 'HEAD'], { cwd: root }).status === 0
const constant = (source, name) => {
  const match = source?.match(new RegExp(`export const ${name} = (\\d+)`))
  return match ? Number(match[1]) : null
}

const currentSchema = fs.readFileSync(path.join(root, DB, 'core-migrations/current-schema.ts'), 'utf8')
const currentEpoch = constant(currentSchema, 'CURRENT_SCHEMA_EPOCH')
const currentRevision = constant(currentSchema, 'CURRENT_SCHEMA_REVISION')
const oldestEpoch = constant(currentSchema, 'OLDEST_SUPPORTED_SCHEMA_EPOCH')
const lock = JSON.parse(fs.readFileSync(path.join(root, DB, 'migrations.lock.json'), 'utf8'))
const fixtures = JSON.parse(fs.readFileSync(path.join(root, DB, 'fixtures/index.json'), 'utf8')).fixtures

const tags = git('tag', '--list', 'desktop-v*', '--sort=creatordate').split('\n').filter(Boolean)
if (tags.length === 0) {
  failures.push('No desktop-v* release tags are available. Fetch tags (CI: fetch-depth: 0) so released history can be checked.')
}

function releasedSchema(tag) {
  const schema = show(tag, `${DB}/core-migrations/current-schema.ts`)
  if (schema) return { epoch: constant(schema, 'CURRENT_SCHEMA_EPOCH'), revision: constant(schema, 'CURRENT_SCHEMA_REVISION') }
  let files = []
  try { files = git('ls-tree', '--name-only', tag, `${DB}/core-migrations/`).split('\n') } catch { return null }
  const ids = files.map((file) => /\/(\d{3})_/.exec(file)?.[1]).filter(Boolean).map(Number)
  return ids.length ? { epoch: 0, revision: Math.max(...ids) } : null
}

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right)

for (const tag of tags) {
  const releasedLock = show(tag, `${DB}/migrations.lock.json`)
  if (releasedLock) {
    const released = JSON.parse(releasedLock)
    for (const entry of released.migrations) {
      const current = lock.migrations.find(({ id }) => id === entry.id)
      if (!same(current, entry)) {
        failures.push(`Migration ${entry.id} (${entry.name}) shipped in ${tag} and must not change or disappear. Revert it and add a new migration instead.`)
      }
    }
    for (const entry of released.bridges) {
      const current = lock.bridges.find(({ fromEpoch }) => fromEpoch === entry.fromEpoch)
      if (!same(current, entry)) {
        failures.push(`The epoch ${entry.fromEpoch}->${entry.toEpoch} bridge shipped in ${tag} and must not change. Ship repairs as a new migration or preflight repair.`)
      }
    }
    for (const entry of released.checkpoints) {
      if (!same(lock.checkpoints.find(({ epoch }) => epoch === entry.epoch), entry)) {
        failures.push(`The epoch ${entry.epoch} checkpoint shipped in ${tag} and must not change.`)
      }
    }
  }

  const schema = releasedSchema(tag)
  if (!schema || schema.epoch < oldestEpoch) continue
  const atHead = schema.epoch === currentEpoch && schema.revision === currentRevision
  if (!atHead && !fixtures.some((fixture) => fixture.epoch === schema.epoch && fixture.revision === schema.revision)) {
    failures.push(`${tag} shipped epoch ${schema.epoch} revision ${schema.revision}, but no fixture covers it. Run \`pnpm db:fixture ${tag}\`.`)
  }
}

for (const fixture of fixtures) {
  const ref = fixture.source.replace(/^(commit|release):/, '')
  let resolved = null
  try { resolved = git('rev-parse', '--verify', `${ref}^{commit}`) } catch { /* reported below */ }
  if (!resolved) failures.push(`Fixture ${fixture.file} names unknown source ${fixture.source}.`)
  else if (!isAncestor(resolved)) {
    failures.push(`Fixture ${fixture.file} was built from ${fixture.source}, which is not merged history. Build fixtures from released or merged code only.`)
  }
}

if (failures.length) {
  console.error('Database release checks failed:\n')
  for (const failure of failures) console.error(`- ${failure}`)
  console.error(`\nSee ${GUIDE}.`)
  process.exit(1)
}
console.log(`Database release checks passed (${tags.length} release tags, ${fixtures.length} fixtures).`)

if (!process.argv.includes('--no-tests')) {
  const run = spawnSync(process.execPath, [path.join(root, 'scripts/electron-vitest.mjs'), 'src/main/db'], { cwd: root, stdio: 'inherit' })
  process.exit(run.status ?? 1)
}
