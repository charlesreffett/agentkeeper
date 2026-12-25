#!/usr/bin/env node
// Builds a database fixture with the migration code of a released build, so
// upgrade tests run against what that build actually wrote rather than what
// the code under test believes it wrote.
//
//   pnpm db:fixture <tag-or-commit> [--seed path/to/seed.sql] [--name name]
//
// Without --seed every application table receives two synthetic rows (one in
// single-row tables) that satisfy its foreign keys. Use --seed when a table needs meaningful data,
// for example JSON a later migration parses.
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const desktop = path.join(root, 'apps/desktop')
const fixtures = path.join(desktop, 'src/main/db/fixtures')

function usage(message) {
  if (message) console.error(message)
  console.error('Usage: pnpm db:fixture <tag-or-commit> [--seed file.sql] [--name name]')
  process.exit(1)
}

const args = process.argv.slice(2)
const ref = args.find((arg, index) => !arg.startsWith('--') && !args[index - 1]?.startsWith('--'))
if (!ref) usage()
const option = (name) => {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : args[index + 1]
}
const seedPath = option('seed') ? path.resolve(option('seed')) : undefined
if (seedPath && !fs.existsSync(seedPath)) usage(`Seed file not found: ${seedPath}`)

const git = (...gitArgs) => execFileSync('git', gitArgs, { cwd: root, encoding: 'utf8' }).trim()
let sha
try {
  sha = git('rev-parse', '--verify', `${ref}^{commit}`)
} catch {
  usage(`Unknown git ref: ${ref}`)
}
const tag = git('tag', '--points-at', sha).split('\n').find((name) => name.startsWith('desktop-v'))
const source = tag ? `release:${tag}` : `commit:${sha.slice(0, 12)}`
const name = option('name') ?? (tag ?? `commit-${sha.slice(0, 12)}`)
const outputFile = `releases/${name}.sql`

const build = path.join(desktop, '.fixture-build', sha)
fs.rmSync(build, { recursive: true, force: true })
fs.mkdirSync(build, { recursive: true })
const output = path.join(build, 'result.json')
try {
  const archive = execFileSync('git', ['archive', sha, 'apps/desktop/src/main/db', 'apps/desktop/src/shared'], { cwd: root, maxBuffer: 256 * 1024 * 1024 })
  execFileSync('tar', ['-x', '-C', build], { input: archive })
  const dbDirectory = path.join(build, 'apps/desktop/src/main/db')
  if (!fs.existsSync(path.join(dbDirectory, 'index.ts'))) throw new Error(`${ref} has no desktop database module`)
  fs.writeFileSync(path.join(dbDirectory, 'generate-fixture.test.ts'), generator({
    output,
    seed: seedPath ? fs.readFileSync(seedPath, 'utf8') : null,
  }))
  const run = spawnSync(process.execPath, [path.join(root, 'scripts/electron-vitest.mjs'), path.relative(desktop, path.join(dbDirectory, 'generate-fixture.test.ts'))], {
    cwd: root,
    stdio: 'inherit',
  })
  if (run.status !== 0) throw new Error(`Fixture generation with ${ref} failed`)

  const result = JSON.parse(fs.readFileSync(output, 'utf8'))
  fs.mkdirSync(path.join(fixtures, 'releases'), { recursive: true })
  fs.writeFileSync(path.join(fixtures, outputFile), result.sql)
  const indexPath = path.join(fixtures, 'index.json')
  const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'))
  const entry = { file: outputFile, epoch: result.epoch, revision: result.revision, source }
  index.fixtures = index.fixtures.filter((fixture) => fixture.file !== outputFile)
  index.fixtures.push(entry)
  fs.writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`)
  console.log(`Wrote fixtures/${outputFile} (epoch ${result.epoch}, revision ${result.revision}, ${source}).`)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  fs.rmSync(build, { recursive: true, force: true })
  try { fs.rmdirSync(path.join(desktop, '.fixture-build')) } catch { /* other builds remain */ }
}

function generator({ output, seed }) {
  return `
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'vitest'
import { getRawSqlite, initDb } from './index'

const OUTPUT = ${JSON.stringify(output)}
const SEED: string | null = ${JSON.stringify(seed)}
const FIXED_TIME = 1_760_000_000_000

type Db = ReturnType<typeof getRawSqlite>

function quote(value: unknown): string {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number' || typeof value === 'bigint') return String(value)
  if (Buffer.isBuffer(value)) return "X'" + value.toString('hex') + "'"
  return "'" + String(value).replaceAll("'", "''") + "'"
}

function applicationTables(db: Db): string[] {
  return (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('app_migrations', 'app_schema', '__drizzle_migrations') ORDER BY name").all() as Array<{ name: string }>).map((row) => row.name)
}

function seedSynthetic(db: Db): void {
  const tables = applicationTables(db)
  const parents = new Map(tables.map((table) => [table, (db.prepare('PRAGMA foreign_key_list("' + table + '")').all() as Array<{ table: string; from: string; to: string | null }>)]))
  const ordered: string[] = []
  const visit = (table: string, trail: string[]) => {
    if (ordered.includes(table)) return
    if (trail.includes(table)) throw new Error('Foreign-key cycle at ' + table + '; pass --seed')
    for (const fk of parents.get(table) ?? []) if (fk.table !== table && tables.includes(fk.table)) visit(fk.table, [...trail, table])
    ordered.push(table)
  }
  for (const table of tables) visit(table, [])

  const inserted = new Map<string, Array<Record<string, unknown>>>()
  for (const table of ordered) {
    const columns = db.prepare('PRAGMA table_xinfo("' + table + '")').all() as Array<{ name: string; type: string; dflt_value: string | null; hidden: number }>
    const rows: Array<Record<string, unknown>> = []
    // A singleton key column admits only the value 1.
    const count = columns.some((column) => column.name === 'singleton') ? 1 : 2
    for (let n = 1; n <= count; n += 1) {
      const row: Record<string, unknown> = {}
      for (const column of columns.filter((candidate) => candidate.hidden === 0)) {
        const fk = (parents.get(table) ?? []).find((candidate) => candidate.from === column.name)
        if (fk) {
          const parentRows = inserted.get(fk.table)
          const parentColumn = fk.to ?? 'rowid'
          row[column.name] = parentRows?.[n - 1]?.[parentColumn] ?? null
          continue
        }
        const type = column.type.toUpperCase()
        const fallback = column.dflt_value
        if (type.includes('INT')) row[column.name] = n
        else if (type.includes('REAL') || type.includes('FLOA') || type.includes('DOUB')) row[column.name] = n + 0.25
        else if (type.includes('BLOB')) row[column.name] = Buffer.from([n])
        else if (fallback && /^'[[{]/.test(fallback)) row[column.name] = fallback.slice(1, -1).replaceAll("''", "'")
        else row[column.name] = table + '.' + column.name + '.' + n
      }
      const names = Object.keys(row)
      try {
        db.prepare('INSERT INTO "' + table + '" (' + names.map((name) => '"' + name + '"').join(', ') + ') VALUES (' + names.map(() => '?').join(', ') + ')').run(...names.map((name) => row[name]))
      } catch (error) {
        throw new Error('Synthetic row for ' + table + ' was rejected (' + (error as Error).message + '); pass --seed')
      }
      rows.push(row)
    }
    inserted.set(table, rows)
  }
}

function dump(db: Db): string {
  const lines = ['PRAGMA foreign_keys=OFF;', 'BEGIN TRANSACTION;']
  const objects = db.prepare("SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, rowid").all() as Array<{ type: string; name: string; sql: string }>
  for (const object of objects.filter((candidate) => candidate.type === 'table')) {
    lines.push(object.sql + ';')
    const columns = (db.prepare('PRAGMA table_info("' + object.name + '")').all() as Array<{ name: string }>).map((column) => '"' + column.name + '"')
    for (const row of db.prepare('SELECT * FROM "' + object.name + '" ORDER BY ' + columns.join(', ')).raw().all() as unknown[][]) {
      lines.push('INSERT INTO "' + object.name + '" VALUES(' + row.map(quote).join(',') + ');')
    }
  }
  const hasSequence = db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'sqlite_sequence'").get()
  if (hasSequence) {
    lines.push('DELETE FROM sqlite_sequence;')
    for (const row of db.prepare('SELECT name, seq FROM sqlite_sequence ORDER BY name').raw().all() as unknown[][]) {
      lines.push('INSERT INTO sqlite_sequence VALUES(' + row.map(quote).join(',') + ');')
    }
  }
  for (const object of objects.filter((candidate) => candidate.type !== 'table')) lines.push(object.sql + ';')
  lines.push('COMMIT;')
  return lines.join('\\n') + '\\n'
}

test('generate fixture from released code', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-fixture-'))
  try {
    await initDb(userData, 'fixture')
    const db = getRawSqlite()
    if (SEED) db.exec(SEED)
    else seedSynthetic(db)
    const violations = db.pragma('foreign_key_check') as unknown[]
    if (violations.length > 0) throw new Error('Seeded fixture has foreign-key violations')
    const hasJournal = db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'app_migrations'").get()
    if (hasJournal) db.prepare('UPDATE app_migrations SET applied_at = ?, duration_ms = 0').run(FIXED_TIME)
    const stamped = db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'app_schema'").get()
      ? db.prepare('SELECT epoch, revision FROM app_schema WHERE singleton = 1').get() as { epoch: number; revision: number }
      : { epoch: 0, revision: (db.prepare('SELECT MAX(id) AS id FROM app_migrations').get() as { id: number }).id }
    if (stamped && 'epoch' in stamped && db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'app_schema'").get()) {
      db.prepare('UPDATE app_schema SET updated_at = ?').run(FIXED_TIME)
    }
    fs.writeFileSync(OUTPUT, JSON.stringify({ ...stamped, sql: dump(db) }))
    db.close()
  } finally {
    fs.rmSync(userData, { recursive: true, force: true })
  }
})
`
}
