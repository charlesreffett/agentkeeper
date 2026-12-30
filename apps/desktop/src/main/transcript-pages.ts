import fs from 'node:fs'
import { t } from './translate'
import Database from 'better-sqlite3'
import type { SessionTranscript, TranscriptEvent, TranscriptRequest } from '../shared/ipc-contract'
import { messageSnippet, messageText } from '../shared/session-search'
import { codexImagesFromResponseItem, normalizeCodexTranscriptEvent } from './harness/codex-transcript'
import { normalizeEvent, readSession, transcriptFile } from './sessions'

const PAGE_BYTES = 1024 * 1024
const PAGE_EVENTS = 500
interface Span { start: number; end: number; ordinal: number; image?: Span[] }
interface Source { file: string; mtime: number; size: number; spans: Span[]; first: number; last: number }
interface Hit { position: number; uuid: string; body: string }

// The index lives only for the runtime's lifetime. Keep payloads in the original
// file and seek to them by byte offset. Each file has a contiguous FTS row range.
export class MessageIndex {
  private readonly db = new Database(':memory:')
  private next = 1

  constructor() {
    this.db.exec(`CREATE VIRTUAL TABLE messages USING fts5(
      folded, body UNINDEXED, position UNINDEXED, uuid UNINDEXED, tokenize='trigram case_sensitive 1'
    )`)
  }

  replace(rows: Hit[], previous?: Pick<Source, 'first' | 'last'>) {
    const insert = this.db.prepare('INSERT INTO messages(rowid, folded, body, position, uuid) VALUES (?, ?, ?, ?, ?)')
    const first = this.next
    this.db.transaction(() => {
      if (previous) this.db.prepare('DELETE FROM messages WHERE rowid BETWEEN ? AND ?').run(previous.first, previous.last)
      for (const row of rows) insert.run(this.next++, row.body.toLowerCase(), row.body, row.position, row.uuid)
    })()
    return { first, last: this.next - 1 }
  }

  find(source: Pick<Source, 'first' | 'last'>, query: string, one = false): Hit[] {
    const needle = query.trim().toLowerCase()
    if (!needle || needle.length > 1000 || source.last < source.first) return []
    // MATCH needs three code points. Quote syntax characters as literal text.
    const trigram = Array.from(needle).length >= 3 && !needle.includes('\0')
    const predicate = trigram ? 'folded MATCH ?' : 'instr(folded, ?) > 0' // i18n-ignore: SQL predicate
    return this.db.prepare(`SELECT position, uuid, body FROM messages
      WHERE rowid BETWEEN ? AND ? AND ${predicate} ORDER BY rowid LIMIT ?`)
      .all(source.first, source.last, trigram ? '"' + needle.replaceAll('"', '""') + '"' : needle, one ? 1 : -1) as Hit[]
  }
}

let index: MessageIndex | undefined
const sources = new Map<string, Source>()
const pending = new Map<string, Promise<Source | null | undefined>>()

function parse(line: Buffer): unknown {
  try { return JSON.parse(line.toString('utf8')) } catch { return undefined }
}

async function scan(file: string, id: string, codex: boolean, stat: fs.Stats, previous?: Source): Promise<Source> {
  const spans: Span[] = []
  const rows: Hit[] = []
  let images: Span[] = []
  let ordinal = 0
  let offset = 0
  let tail: Buffer[] = []
  function consume(line: Buffer) {
    const raw = parse(line)
    const start = offset
    offset += line.length + 1
    if (raw === undefined) return
    const span = { start, end: offset - 1, ordinal: ordinal++ }
    if (codex && codexImagesFromResponseItem(raw).length) images.push(span)
    const event = codex ? normalizeCodexTranscriptEvent(raw, `${id}:${span.ordinal}`) : normalizeEvent(raw)
    if (!event) return
    const body = messageText(event)
    if (body) rows.push({ body, uuid: event.uuid, position: spans.length })
    if (event.role === 'user' && images.length) {
      spans.push({ ...span, image: images })
      images = []
    } else spans.push(span)
  }
  if (stat.size) {
    for await (const chunk of fs.createReadStream(file, { end: stat.size - 1 })) {
      const data = chunk as Buffer
      let start = 0
      for (let end = data.indexOf(10); end >= 0; end = data.indexOf(10, start)) {
        const slice = data.subarray(start, end)
        consume(tail.length ? Buffer.concat([...tail, slice]) : slice)
        tail = []
        start = end + 1
      }
      if (start < data.length) tail.push(data.subarray(start))
    }
    if (tail.length) consume(Buffer.concat(tail))
  }
  const range = (index ??= new MessageIndex()).replace(rows, previous)
  return { file, size: stat.size, mtime: stat.mtimeMs, spans, ...range }
}

async function locate(cwd: string | null, id: string, harness?: string) {
  const key = JSON.stringify([cwd, id, harness])
  const running = pending.get(key)
  if (running) return running
  const load = async () => {
    const previous = sources.get(key)
    const file = previous?.file ?? await transcriptFile(cwd, id, harness)
    // undefined denotes a provider-backed transcript, null a missing log.
    if (file == null) return file
    const stat = await fs.promises.stat(file).catch(() => null)
    if (!stat) {
      if (previous) index?.replace([], previous)
      sources.delete(key)
      return null
    }
    if (previous && previous.size === stat.size && previous.mtime === stat.mtimeMs) return previous
    const next = await scan(file, id, harness === 'codex', stat, previous)
    sources.set(key, next)
    return next
  }
  const work = load().finally(() => pending.delete(key))
  pending.set(key, work)
  return work
}

async function readSpan(file: fs.promises.FileHandle, span: Span) {
  const bytes = Buffer.allocUnsafe(span.end - span.start)
  let read = 0
  while (read < bytes.length) {
    const { bytesRead } = await file.read(bytes, read, bytes.length - read, span.start + read)
    if (!bytesRead) throw new Error(t('sessions.search.historyError'))
    read += bytesRead
  }
  return parse(bytes)
}

async function readEvent(file: fs.promises.FileHandle, span: Span, id: string, harness?: string) {
  const raw = await readSpan(file, span)
  const event = harness === 'codex' ? normalizeCodexTranscriptEvent(raw, `${id}:${span.ordinal}`) : normalizeEvent(raw)
  if (!event) throw new Error(t('sessions.search.historyError'))
  if (span.image) {
    const images = await Promise.all(span.image.map(async row => codexImagesFromResponseItem(await readSpan(file, row))))
    event.content.unshift(...images.flat())
  }
  return event
}

async function readWindow(
  total: number, request: Exclude<TranscriptRequest, { kind: 'find' }>,
  get: (position: number) => Promise<TranscriptEvent>,
): Promise<Pick<SessionTranscript, 'events' | 'before'>> {
  if (request.kind === 'tool') {
    const event = await get(request.position)
    const block = event.content[request.block]
    if (event.uuid !== request.uuid || block?.type !== 'tool_result') throw new Error(t('sessions.search.historyError'))
    return { events: [{ ...event, content: [block] }] }
  }
  const events: TranscriptEvent[] = []
  let position = Math.min(total, request.before ?? total)
  let turns = 0
  let bytes = 0
  while (position > 0 && turns < 10 && events.length < PAGE_EVENTS) {
    const event = await get(position - 1)
    const content = event.content.map((block, i) => {
      if (block.type !== 'tool_result') return block
      const size = typeof block.content === 'string' ? block.content.length : JSON.stringify(block.content)?.length ?? 0
      if (size <= 4096) return block
      return { ...block, content: '', deferred: { position: position - 1, block: i, uuid: event.uuid } }
    })
    const compact = { ...event, content }
    bytes += Buffer.byteLength(JSON.stringify(compact))
    if (events.length && bytes > PAGE_BYTES) break
    if (!event.isMeta && !event.isSidechain && event.role === 'user' && content.some(b => b.type !== 'tool_result')) turns++
    events.push(compact)
    position--
  }
  return { events: events.reverse(), ...(position > 0 ? { before: position } : {}) }
}

export async function searchTranscript(cwd: string | null, id: string, harness: string | undefined, query: string) {
  const source = await locate(cwd, id, harness)
  if (source) {
    const hit = index!.find(source, query, true)[0]
    return hit ? messageSnippet(hit.body, query.trim().toLowerCase()) : null
  }
  if (!query || source === null) return null
  const transcript = await readSession(cwd, id, harness)
  for (const event of transcript?.events ?? []) {
    const snippet = messageSnippet(messageText(event), query.trim().toLowerCase())
    if (snippet) return snippet
  }
  return null
}

export async function readTranscriptPage(cwd: string | null, id: string, harness: string | undefined, request: TranscriptRequest): Promise<SessionTranscript | null> {
  const source = await locate(cwd, id, harness)
  if (source === null) return null
  const transcript = source
    ? { id, projectPath: cwd, path: source.file, versions: [], gitBranch: null, lastActivityAt: source.mtime, events: [] }
    : await readSession(cwd, id, harness)
  if (!transcript) return null
  if (request.kind === 'find') {
    const needle = request.query.trim().toLowerCase()
    const matches = source ? index!.find(source, needle).map(({ position, uuid }) => ({ position, uuid }))
      : transcript.events.flatMap((event, position) => messageText(event).toLowerCase().includes(needle) ? [{ position, uuid: event.uuid }] : [])
    return { ...transcript, events: [], matches }
  }
  const file = source ? await fs.promises.open(source.file, 'r') : null
  try {
    const page = await readWindow(source?.spans.length ?? transcript.events.length, request, async position =>
      source && file ? readEvent(file, source.spans[position]!, id, harness) : transcript.events[position]!)
    return { ...transcript, ...page }
  } finally { await file?.close() }
}
