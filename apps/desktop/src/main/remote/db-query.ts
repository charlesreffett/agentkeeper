import Database from 'better-sqlite3'

export interface DbQueryResult {
  columns: string[]
  rows: unknown[][]
  truncated: boolean
}

export interface DbQueryLimits {
  maxRows: number
  maxBytes: number
}

// Token hashes authenticate remote clients, and plugins may keep credentials
// in their storage. SQL has no way to spell an identifier that avoids these.
const PRIVATE_TABLES = /remote_tokens|remote_devices|plugin_storage/i

/** Runs one SELECT on its own read-only connection. */
export function runReadOnlyQuery(dbPath: string, sql: string, limits: DbQueryLimits): DbQueryResult {
  if (!/^\s*(select|with)\b/i.test(sql)) throw new Error('Only a single SELECT statement is allowed.') // i18n-ignore: agent-facing
  if (PRIVATE_TABLES.test(sql)) throw new Error('remote_tokens, remote_devices, and plugin_storage are not available.') // i18n-ignore: agent-facing
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    db.pragma('query_only = ON')
    db.pragma('trusted_schema = OFF')
    const statement = db.prepare(sql)
    // A data-modifying WITH has no result set or is not read-only.
    if (!statement.reader || !statement.readonly) throw new Error('Only a single SELECT statement is allowed.') // i18n-ignore: agent-facing
    const columns = statement.columns().map((c) => c.name)
    const rows: unknown[][] = []
    let bytes = 0
    let truncated = false
    for (const raw of statement.raw(true).iterate() as Iterable<unknown[]>) {
      const row = raw.map((value) => (
        Buffer.isBuffer(value) ? `<${value.length} bytes>` : typeof value === 'bigint' ? value.toString() : value
      ))
      bytes += JSON.stringify(row).length
      if (rows.length >= limits.maxRows || bytes > limits.maxBytes) { truncated = true; break }
      rows.push(row)
    }
    return { columns, rows, truncated }
  } finally {
    db.close()
  }
}
