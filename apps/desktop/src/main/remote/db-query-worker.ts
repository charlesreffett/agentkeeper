import { runReadOnlyQuery, type DbQueryLimits, type DbQueryResult } from './db-query'
import { workerPort } from '../runtime/worker-port'

export interface DbQueryRequest { dbPath: string; sql: string; limits: DbQueryLimits }
export type DbQueryReply = { ok: true; result: DbQueryResult } | { ok: false; error: string }

const port = workerPort()
port.onMessage((data: DbQueryRequest) => {
  let reply: DbQueryReply
  try {
    reply = { ok: true, result: runReadOnlyQuery(data.dbPath, data.sql, data.limits) }
  } catch (error) {
    reply = { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  port.postMessage(reply)
})
