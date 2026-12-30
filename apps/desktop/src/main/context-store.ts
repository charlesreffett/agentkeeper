import { createHash } from 'node:crypto'
import { getRawSqlite } from './db'
import type { Attachment, UsageLimitHold } from '../shared/ipc-contract'
import type { ContextNotes, ContextPreview } from '../shared/session-context'
import { t } from './translate'

export interface Recovery {
  info: UsageLimitHold
  replay: Array<{ type: 'user'; message: { role: 'user'; content: unknown }; uuid?: string }>
  dispatching?: boolean
}
interface Columns {
  notes: ContextNotes
  checkpoint: { lines: string[]; updated: number }
  pending: { prefix: string; images: string[]; descriptions?: string[] }
  recovery: Recovery
}

export function readContext<K extends keyof Columns>(id: string, column: K): Columns[K] | null {
  const value = getRawSqlite().prepare('SELECT ' + column + ' FROM session_context WHERE agent_id=?').pluck().get(id)
  return typeof value === 'string' ? JSON.parse(value) : null
}

export function writeContext<K extends keyof Columns>(id: string, column: K, value: Columns[K] | null) {
  const db = getRawSqlite()
  if (!value) {
    db.prepare('UPDATE session_context SET ' + column + '=NULL WHERE agent_id=?').run(id)
    return
  }
  db.prepare(`INSERT INTO session_context(agent_id,${column}) SELECT local_id, ? FROM agents WHERE local_id=?
    ON CONFLICT(agent_id) DO UPDATE SET ${column}=excluded.${column}`).run(JSON.stringify(value), id)
}

export function recoveries(): Recovery[] {
  return getRawSqlite().prepare('SELECT recovery FROM session_context WHERE recovery IS NOT NULL')
    .pluck().all().map(value => JSON.parse(String(value)))
}

export function rememberLine(id: string, role: string, text: string) {
  if (!text.trim()) return
  const lines = readContext(id, 'checkpoint')?.lines ?? []
  const line = role + ': ' + text.trim().slice(0, 600)
  if (lines.at(-1) === line) return
  writeContext(id, 'checkpoint', { lines: [...lines.slice(-79), line], updated: Date.now() })
}

export function digest(data: string) {
  return createHash('sha256').update(data).digest('hex')
}

// Keep unusual legacy encodings verbatim. Digests are over the original text.
export function imageBytes(data: string): Buffer | null {
  const bytes = Buffer.from(data, 'base64')
  return bytes.toString('base64') === data ? bytes : null
}

export function captureImages(id: string, source: string, attachments?: Attachment[]) {
  for (const a of attachments ?? []) {
    if (typeof a.mimeType !== 'string' || typeof a.content !== 'string' || !/^image\/(png|jpeg|gif|webp)$/.test(a.mimeType) || !a.content || a.content.length > 12_000_000 ||
      !/^[a-zA-Z0-9+/]+={0,2}$/.test(a.content)) continue
    const key = digest(a.content)
    const db = getRawSqlite()
    if (db.prepare('SELECT 1 FROM session_images WHERE agent_id=? AND digest=?').get(id, key)) continue
    const bytes = imageBytes(a.content)
    db.prepare(`INSERT OR IGNORE INTO session_images(agent_id,digest,name,mime,data,source,bytes)
      SELECT local_id,?,?,?,?,?,? FROM agents WHERE local_id=?`).run(key, a.name, a.mimeType, bytes ? '' : a.content, source, bytes, id)
  }
}

export function storedImages(id: string): ContextPreview['images'] {
  return getRawSqlite().prepare('SELECT digest,name,mime,coalesce(4*((length(bytes)+2)/3),length(data)) AS size,source FROM session_images WHERE agent_id=? ORDER BY rowid DESC')
    .all(id) as ContextPreview['images']
}

export function imageIds(content: unknown): string[] {
  if (!Array.isArray(content)) return []
  return content.flatMap(block => block?.type === 'image' && typeof block.source?.data === 'string'
    ? [digest(block.source.data)] : [])
}

export function imageBlocks(id: string, ids: string[]) {
  const find = getRawSqlite().prepare('SELECT data,bytes,mime FROM session_images WHERE agent_id=? AND digest=?')
  return ids.map(key => {
    const row = find.get(id, key) as { data: string; bytes: Buffer | null; mime: string } | undefined
    const data = row?.bytes?.toString('base64') ?? row?.data
    if (!row || !data || digest(data) !== key) throw new Error(t('errors.contextStore.aSelectedImageIsMissingOr'))
    return { type: 'image', source: { type: 'base64', media_type: row.mime, data } }
  })
}
