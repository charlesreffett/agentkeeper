import { runReadOnlyQuery, type DbQueryLimits, type DbQueryResult } from './db-query'

export interface DbQueryRequest { dbPath: string; sql: string; limits: DbQueryLimits }
export type DbQueryReply = { ok: true; result: DbQueryResult } | { ok: false; error: string }

process.parentPort.on('message', ({ data }: { data: DbQueryRequest }) => {
  let reply: DbQueryReply
  try {
    reply = { ok: true, result: runReadOnlyQuery(data.dbPath, data.sql, data.limits) }
  } catch (error) {
    reply = { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  process.parentPort.postMessage(reply)
})
