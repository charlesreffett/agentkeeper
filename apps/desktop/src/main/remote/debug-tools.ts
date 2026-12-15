import { app, BrowserWindow, utilityProcess } from 'electron'
import { getRawSqlite } from '../db/index'
import { getHarnessUpdatesState } from '../harness-updates'
import { collectHarnessDiagnostics } from '../harness/diagnostics'
import { harnessRegistry } from '../harness/index'
import type { DbQueryResult } from './db-query'
import type { DbQueryReply, DbQueryRequest } from './db-query-worker'
import queryWorkerPath from './db-query-worker?modulePath'
import { listRuntimes, publicSettings, RemoteError } from './service'

const QUERY_TIMEOUT_MS = 5_000
const MAX_SCREENSHOT_WIDTH = 1_600

export function getHarnessDiagnostics() {
  return collectHarnessDiagnostics(harnessRegistry.list(), getHarnessUpdatesState())
}

/**
 * Runs in a process of its own: SQLite calls cannot be interrupted from
 * JavaScript, so killing the process is the only dependable time limit.
 */
export function queryDatabase(sql: string, maxRows: number): Promise<DbQueryResult> {
  return new Promise((resolve, reject) => {
    const worker = utilityProcess.fork(queryWorkerPath, [], { serviceName: 'Database query' }) // i18n-ignore: process name
    const finish = (settle: () => void) => {
      clearTimeout(timer)
      worker.removeAllListeners()
      worker.kill()
      settle()
    }
    const timer = setTimeout(
      () => finish(() => reject(new RemoteError(400, `Query exceeded ${QUERY_TIMEOUT_MS / 1000} seconds.`))), // i18n-ignore: agent-facing
      QUERY_TIMEOUT_MS,
    )
    worker.once('message', (reply: DbQueryReply) => finish(() => {
      if (reply.ok) resolve(reply.result)
      else reject(new RemoteError(400, reply.error))
    }))
    worker.once('exit', () => finish(() => reject(new Error('The query process exited unexpectedly.')))) // i18n-ignore: agent-facing
    const request: DbQueryRequest = { dbPath: getRawSqlite().name, sql, limits: { maxRows, maxBytes: 100_000 } }
    worker.postMessage(request)
  })
}

export function getAppState() {
  return {
    version: app.getVersion(),
    packaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    uptimeSeconds: Math.round(process.uptime()),
    userData: app.getPath('userData'),
    windows: BrowserWindow.getAllWindows().length,
    settings: publicSettings(),
    activeRuntimes: listRuntimes(),
  }
}

export async function screenshotWindow(): Promise<string> {
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
  if (!win) throw new RemoteError(409, 'AgentKeeper has no open window.') // i18n-ignore: agent-facing
  const image = await win.webContents.capturePage()
  if (image.isEmpty()) throw new RemoteError(409, 'The window is not visible, so nothing could be captured.') // i18n-ignore: agent-facing
  const sized = image.getSize().width > MAX_SCREENSHOT_WIDTH ? image.resize({ width: MAX_SCREENSHOT_WIDTH }) : image
  return sized.toPNG().toString('base64')
}
