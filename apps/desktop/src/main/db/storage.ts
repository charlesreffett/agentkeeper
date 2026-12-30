import type Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { t } from '../translate'
import { digest, imageBytes } from '../context-store'
import type { DatabaseStorage } from '../../shared/ipc-contract'

type Db = Database.Database
const MiB = 1024 * 1024
const pruneKey = 'storage.trimActionOutput'
const reclaimKey = 'storage.reclaimOnStop'

function flag(db: Db, key: string) {
  return db.prepare('SELECT value FROM app_state WHERE key=?').pluck().get(key) === 'true'
}

function setFlag(db: Db, key: string, enabled: boolean) {
  db.prepare('INSERT OR REPLACE INTO app_state(key,value) VALUES (?,?)').run(key, String(enabled))
}

function pages(db: Db) {
  const pageSize = db.pragma('page_size', { simple: true }) as number
  const count = db.pragma('page_count', { simple: true }) as number
  const free = db.pragma('freelist_count', { simple: true }) as number
  const reserve = Math.floor(Math.min(count * 0.05, 64 * MiB / pageSize))
  const incremental = db.pragma('auto_vacuum', { simple: true }) === 2
  return { pageSize, count, free, reserve, incremental }
}

function walSize(db: Db) {
  return fs.statSync(db.name + '-wal', { throwIfNoEntry: false })?.size ?? 0
}

export function storageInfo(db: Db): DatabaseStorage {
  const { pageSize, count, free, incremental } = pages(db)
  const dir = path.join(path.dirname(db.name), 'backups')
  const backups = fs.existsSync(dir) ? fs.readdirSync(dir)
    .filter(name => /^agentkeeper-before-migration-.*\.db$/.test(name))
    .reduce((sum, name) => sum + (fs.statSync(path.join(dir, name), { throwIfNoEntry: false })?.size ?? 0), 0) : 0
  // Limit page inspection to the requested tables and their indexes.
  const size = db.prepare(`SELECT coalesce(sum(pgsize),0) FROM dbstat
    WHERE aggregate = 1 AND name IN (SELECT name FROM sqlite_master WHERE tbl_name GLOB ?)`).pluck()
  return {
    database: count * pageSize, free: free * pageSize, backups, wal: walSize(db),
    images: size.get('session_images') as number, usage: size.get('usage_*') as number,
    actions: size.get('action_runs') as number, incremental,
    trim: flag(db, pruneKey), scheduled: flag(db, reclaimKey),
  }
}

// Process one attachment per tick. An interruption leaves every row readable.
export function convertNextImage(db: Db, cursor: number): number | null {
  const row = db.prepare(`SELECT rowid, digest, data FROM session_images
    WHERE rowid > ? AND bytes IS NULL ORDER BY rowid LIMIT 1`).get(cursor) as
    { rowid: number; digest: string; data: string } | undefined
  if (!row) return null
  const bytes = imageBytes(row.data)
  if (bytes && digest(row.data) === row.digest) {
    db.prepare("UPDATE session_images SET bytes=?, data='' WHERE rowid=? AND digest=? AND bytes IS NULL")
      .run(bytes, row.rowid, row.digest)
  }
  return row.rowid
}

export function trimActionOutput(db: Db) {
  if (!flag(db, pruneKey)) return
  db.prepare(`WITH history AS (
    SELECT rowid AS id, ended_at, row_number() OVER (
      PARTITION BY project_path ORDER BY ended_at DESC, rowid DESC
    ) AS position FROM action_runs WHERE ended_at IS NOT NULL AND output_tail <> ''
  )
  UPDATE action_runs SET output_tail='' WHERE rowid IN (
    SELECT id FROM history WHERE position > 100 AND ended_at < ? LIMIT 32
  )`).run(Date.now() - 30 * 86_400_000)
}

function canWrite(db: Db) {
  const { bavail, bsize } = fs.statfsSync(path.dirname(db.name))
  if (bavail * bsize < 64 * MiB) return false
  if (walSize(db) < 32 * MiB) return true
  const [state] = db.pragma('wal_checkpoint(PASSIVE)') as { log: number; checkpointed: number }[]
  return !!state && state.log >= 0 && state.log === state.checkpointed
}

export function reclaimBatch(db: Db, limit: number, manual = false) {
  const { incremental, free, reserve } = pages(db)
  const excess = free - (manual ? 0 : reserve)
  if (!incremental || excess <= 0 || !canWrite(db)) return false
  db.pragma(`incremental_vacuum(${Math.min(limit, excess)})`)
  return true
}

export async function manageStorage(db: Db, action: unknown): Promise<DatabaseStorage> {
  if (action === 'trim' || action === 'keep') setFlag(db, pruneKey, action === 'trim')
  else if (action === 'reclaim') {
    if (!pages(db).incremental) {
      checkRoom(db)
      setFlag(db, reclaimKey, true)
    } else {
      const deadline = Date.now() + 2000
      while (Date.now() < deadline && reclaimBatch(db, 64, true)) {
        await new Promise(resolve => setTimeout(resolve, 10))
      }
    }
  } else if (action !== 'inspect') throw new Error(t('settings.storage.invalid'))
  return storageInfo(db)
}

function checkRoom(db: Db) {
  const { count, pageSize } = pages(db)
  const { bavail, bsize } = fs.statfsSync(path.dirname(db.name))
  if (bavail * bsize < count * pageSize * 3 + 128 * MiB) throw new Error(t('settings.storage.lowSpace'))
}

// The daemon still owns its lock and has stopped serving requests. Never swap
// a database out from under another connection or rebuild on the startup path.
export function upgradeStorageOnStop(db: Db) {
  const { incremental, count, pageSize } = pages(db)
  if (incremental || (count * pageSize > 128 * MiB && !flag(db, reclaimKey))) return
  checkRoom(db)
  db.pragma('auto_vacuum = INCREMENTAL')
  db.exec('VACUUM')
  setFlag(db, reclaimKey, false)
  db.pragma('wal_checkpoint(TRUNCATE)')
}

export function startStorageMaintenance(db: Db) {
  const changes = db.prepare('SELECT total_changes()').pluck()
  let last = changes.get()
  let cursor: number | null = 0
  let batch = 4
  let nextTrim = 0
  let timer: NodeJS.Timeout
  function tick() {
    let delay = 60_000
    try {
      if (last !== changes.get()) {
        // Check for a shorter quiet window when periodic writes keep arriving.
        delay = 5000
      } else if (canWrite(db)) {
        if (cursor !== null) {
          cursor = convertNextImage(db, cursor)
          if (cursor !== null) delay = 1000
        } else if (Date.now() >= nextTrim) {
          trimActionOutput(db)
          nextTrim = Date.now() + 3600_000
        } else {
          const start = performance.now()
          if (reclaimBatch(db, batch)) {
            batch = performance.now() - start < 5 ? Math.min(64, batch * 2) : 4
            delay = 1000
          }
        }
      }
      last = changes.get()
    } catch (error) {
      console.warn('[db] deferred storage maintenance', error)
    }
    timer = setTimeout(tick, delay).unref()
  }
  timer = setTimeout(tick, 15_000).unref()
  return () => clearTimeout(timer)
}
