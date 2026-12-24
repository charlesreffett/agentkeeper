import { getRawSqlite } from '../db/index'
import { getHarnessUpdatesState } from '../harness-updates'
import { collectHarnessDiagnostics } from '../harness/diagnostics'
import { harnessRegistry } from '../harness/index'
import { forkWorker } from '../runtime/workers'
import type { DbQueryResult } from './db-query'
import type { DbQueryReply, DbQueryRequest } from './db-query-worker'
import queryWorkerPath from './db-query-worker?modulePath'
import { RemoteError } from './errors'

const QUERY_TIMEOUT_MS = 5_000

export function getHarnessDiagnostics() {
  return collectHarnessDiagnostics(harnessRegistry.list(), getHarnessUpdatesState())
}

/**
 * Runs in a process of its own: SQLite calls cannot be interrupted from
 * JavaScript, so killing the process is the only dependable time limit.
 */
export function queryDatabase(sql: string, maxRows: number): Promise<DbQueryResult> {
  return new Promise((resolve, reject) => {
    const worker = forkWorker(queryWorkerPath, 'Database query') // i18n-ignore: process name
    let done = false
    const finish = (settle: () => void) => {
      if (done) return
      done = true
      clearTimeout(timer)
      worker.kill()
      settle()
    }
    const timer = setTimeout(
      () => finish(() => reject(new RemoteError(400, `Query exceeded ${QUERY_TIMEOUT_MS / 1000} seconds.`))), // i18n-ignore: agent-facing
      QUERY_TIMEOUT_MS,
    )
    worker.on('message', (reply: DbQueryReply) => finish(() => {
      if (reply.ok) resolve(reply.result)
      else reject(new RemoteError(400, reply.error))
    }))
    worker.once('exit', () => finish(() => reject(new Error('The query process exited unexpectedly.')))) // i18n-ignore: agent-facing
    const request: DbQueryRequest = { dbPath: getRawSqlite().name, sql, limits: { maxRows, maxBytes: 100_000 } }
    worker.postMessage(request)
  })
}
