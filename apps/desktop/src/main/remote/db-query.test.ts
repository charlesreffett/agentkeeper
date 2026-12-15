import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { runReadOnlyQuery } from './db-query'

const limits = { maxRows: 10, maxBytes: 10_000 }
let dir: string
let file: string
let db: InstanceType<typeof Database>
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-query-'))
  file = path.join(dir, 'a.db')
  db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.exec("CREATE TABLE t (id INTEGER, b BLOB); CREATE TABLE remote_tokens (secret_hash TEXT); INSERT INTO t VALUES (1, x'0102'), (2, NULL)")
})
afterAll(() => { db.close(); fs.rmSync(dir, { recursive: true }) })

it('runs SELECT and WITH while the app holds the database open', () => {
  expect(runReadOnlyQuery(file, 'SELECT id, b FROM t ORDER BY id', limits)).toEqual({ columns: ['id', 'b'], rows: [[1, '<2 bytes>'], [2, null]], truncated: false })
  expect(runReadOnlyQuery(file, 'WITH x AS (SELECT 1 AS n) SELECT n FROM x', limits).rows).toEqual([[1]])
})

it('limits rows and bytes', () => {
  const series = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT i FROM n'
  expect(runReadOnlyQuery(file, series, limits)).toMatchObject({ truncated: true, rows: { length: 10 } })
  expect(runReadOnlyQuery(file, "SELECT printf('%.*c', 20000, 'x')", limits)).toMatchObject({ truncated: true, rows: [] })
})

it.each([
  "INSERT INTO t VALUES (3, NULL)",
  "UPDATE t SET id = 9",
  "DELETE FROM t",
  "DROP TABLE t",
  "PRAGMA query_only = OFF",
  "ATTACH DATABASE '/tmp/x.db' AS x",
  "WITH x AS (SELECT 1) INSERT INTO t SELECT 1, NULL FROM x RETURNING id",
  "SELECT 1; DELETE FROM t",
  "SELECT secret_hash AS ok FROM remote_tokens",
  'SELECT * FROM "REMOTE_TOKENS"',
])('refuses %s', (sql) => {
  expect(() => runReadOnlyQuery(file, sql, limits)).toThrow()
  expect(db.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 2 })
})
