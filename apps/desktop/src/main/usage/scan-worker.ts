import Database from 'better-sqlite3'
import type { ModelPricing } from '../pricing'
import { pruneUsage } from './ingest'
import { runTranscriptScan, type ScanProgress, type UsageScanSource } from './scan-engine'
import { workerPort } from '../runtime/worker-port'

export type ScanRequest =
  | { type: 'scan'; dbPath: string; sources: UsageScanSource[]; prices: Record<string, ModelPricing>; cutoffMs: number }
  | { type: 'prune'; cutoffMs: number | null }
export type ScanReply =
  | { type: 'progress'; progress: ScanProgress }
  | { type: 'scanned' }
  | { type: 'done' }
  | { type: 'error'; message: string }

let sqlite: InstanceType<typeof Database> | null = null
const port = workerPort()
const send = (reply: ScanReply) => port.postMessage(reply)
port.onMessage(async (data: ScanRequest) => {
  try {
    if (data.type === 'scan') {
      sqlite = new Database(data.dbPath, { fileMustExist: true })
      sqlite.pragma('foreign_keys = ON')
      sqlite.pragma('busy_timeout = 5000')
      await runTranscriptScan(sqlite, data.sources, data.prices, data.cutoffMs,
        (progress) => send({ type: 'progress', progress }))
      send({ type: 'scanned' })
    } else {
      if (data.cutoffMs !== null) pruneUsage(sqlite!, data.cutoffMs)
      sqlite?.close()
      sqlite = null
      send({ type: 'done' })
      process.exit(0)
    }
  } catch (error) {
    sqlite?.close()
    sqlite = null
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) })
    process.exit(1)
  }
})
