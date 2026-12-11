import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const dbDirectory = path.join(root, 'apps/desktop/src/main/db')
export const GUIDE = 'docs/database-migrations.md'

export const paths = {
  currentSchema: path.join(dbDirectory, 'core-migrations/current-schema.ts'),
  registry: path.join(dbDirectory, 'core-migrations/registry.ts'),
  bridgeRegistry: path.join(dbDirectory, 'epoch-upgrades/registry.ts'),
  fixtureIndex: path.join(dbDirectory, 'fixtures/index.json'),
}

export function fail(message) {
  console.error(`${message}\nSee ${GUIDE}.`)
  process.exit(1)
}

export function readConstant(source, name) {
  const match = source.match(new RegExp(`export const ${name} = (\\d+)`))
  if (!match) fail(`Cannot find ${name} in current-schema.ts`)
  return Number(match[1])
}

export function setConstant(source, name, value) {
  return source.replace(new RegExp(`export const ${name} = \\d+`), `export const ${name} = ${value}`)
}

export function readSchemaConstants() {
  const source = fs.readFileSync(paths.currentSchema, 'utf8')
  return {
    source,
    epoch: readConstant(source, 'CURRENT_SCHEMA_EPOCH'),
    oldestEpoch: readConstant(source, 'OLDEST_SUPPORTED_SCHEMA_EPOCH'),
    baseline: readConstant(source, 'CURRENT_EPOCH_BASELINE_REVISION'),
    revision: readConstant(source, 'CURRENT_SCHEMA_REVISION'),
    maxActive: readConstant(source, 'MAX_ACTIVE_MIGRATIONS'),
    previousEpochs: readConstant(source, 'SUPPORTED_PREVIOUS_EPOCHS'),
  }
}

/** Parses `import x from './file'` lines and the entries of the exported array. */
export function readArrayModule(file, exportName) {
  const source = fs.readFileSync(file, 'utf8')
  const pattern = new RegExp(`(export const ${exportName}: [^=]+= \\[)([\\s\\S]*?)(\\n?\\])`)
  const match = source.match(pattern)
  if (!match) fail(`Cannot find the ${exportName} array in ${path.relative(root, file)}`)
  const entries = match[2].split(/[\s,]+/).filter(Boolean)
  return { source, pattern, entries }
}

export function writeArrayModule(file, exportName, { source, pattern }, entries, imports) {
  const body = entries.length ? `\n${entries.map((entry) => `  ${entry},`).join('\n')}\n` : ''
  let next = source.replace(pattern, `$1${body}]`)
  const importLines = imports.map(({ name, from }) => `import ${name} from '${from}'`)
  const lines = next.split('\n')
  const lastImport = lines.reduce((last, line, index) => (line.startsWith('import ') ? index : last), -1)
  lines.splice(lastImport + 1, 0, ...importLines)
  next = lines.join('\n')
  fs.writeFileSync(file, next)
}

export function removeImport(file, name) {
  const source = fs.readFileSync(file, 'utf8')
  fs.writeFileSync(file, source.split('\n').filter((line) => !new RegExp(`^import \\{? ?${name}\\b`).test(line)).join('\n'))
}

export function fixtureIndex() {
  return JSON.parse(fs.readFileSync(paths.fixtureIndex, 'utf8')).fixtures
}

export function hasFixture(epoch, revision) {
  return fixtureIndex().some((fixture) => fixture.epoch === epoch && fixture.revision === revision)
}

export function runLock() {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/electron-vitest.mjs'), 'src/main/db/policy.test.ts', '-t', 'lockfile'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, AGENTKEEPER_DB_LOCK_WRITE: '1' },
  })
  return result.status === 0
}

export function camel(name) {
  return name.replace(/-([a-z0-9])/g, (_, letter) => letter.toUpperCase())
}
