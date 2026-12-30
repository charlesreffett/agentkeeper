import { canonicalPath } from '../canonical-path'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import type { ContentBlock, SessionTranscript, TranscriptEvent } from '../../shared/ipc-contract'
import { t } from '../translate'

function textContent(value: unknown): ContentBlock[] {
  if (typeof value === 'string') return value.trim() ? [{ type: 'text', text: value }] : []
  if (!Array.isArray(value)) return []
  return value.flatMap((raw): ContentBlock[] => {
    if (!raw || typeof raw !== 'object') return []
    const block = raw as Record<string, unknown>
    const type = String(block['type'] ?? '').toLowerCase()
    if ((type === 'text' || type === 'input_text' || type === 'output_text') && typeof block['text'] === 'string') {
      return block['text'].trim() ? [{ type: 'text', text: block['text'] }] : []
    }
    return []
  })
}

export function codexImagesFromResponseItem(raw: unknown): ContentBlock[] {
  if (!raw || typeof raw !== 'object') return []
  const record = raw as Record<string, unknown>
  if (record['type'] !== 'response_item' || !record['payload'] || typeof record['payload'] !== 'object') return []
  const payload = record['payload'] as Record<string, unknown>
  if (payload['type'] !== 'message' || payload['role'] !== 'user' || !Array.isArray(payload['content'])) return []
  return payload['content'].flatMap((rawBlock): ContentBlock[] => {
    if (!rawBlock || typeof rawBlock !== 'object') return []
    const block = rawBlock as Record<string, unknown>
    if (block['type'] !== 'input_image' || typeof block['image_url'] !== 'string') return []
    const imageUrl = block['image_url']
    const separator = imageUrl.indexOf(';base64,')
    if (!imageUrl.startsWith('data:image/') || separator === -1) return []
    const mediaType = imageUrl.slice(5, separator)
    const data = imageUrl.slice(separator + ';base64,'.length)
    if (!data) return []
    return [{ type: 'image', source: { type: 'base64', media_type: mediaType, data } }]
  })
}

// Older Codex wrote `user_message`/`agent_message` events; current builds log
// `item_completed` with a `UserMessage`/`AgentMessage` item instead. Both carry
// the text the user saw, without the context Codex injects into the prompt.
function conversationalMessage(
  payload: Record<string, unknown>,
): { role: 'user' | 'assistant'; content: unknown } | null {
  const type = payload['type']
  if (type === 'user_message') return { role: 'user', content: payload['message'] }
  if (type === 'agent_message') return { role: 'assistant', content: payload['message'] }
  if (type !== 'item_completed' || !payload['item'] || typeof payload['item'] !== 'object') return null
  const item = payload['item'] as Record<string, unknown>
  if (item['type'] === 'UserMessage') return { role: 'user', content: item['content'] }
  if (item['type'] === 'AgentMessage') return { role: 'assistant', content: item['content'] }
  return null
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function localPath(value: unknown): string {
  const raw = typeof value === 'string' ? value : ''
  if (!raw.startsWith('file://')) return raw
  const path = raw.slice('file://'.length)
  try {
    return decodeURI(path)
  } catch {
    // One malformed escape must not abort the whole transcript read.
    return path
  }
}

// The live stream reports a command as the string Codex ran; the rollout keeps
// argv, so rebuild the same `/bin/zsh -lc '…'` form the renderer unwraps.
function commandText(value: unknown): string {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  const parts = value.map(String)
  if (parts.length === 3 && /^-l?c$/.test(parts[1]!)) return `${parts[0]} ${parts[1]} '${parts[2]!.replaceAll("'", `'\\''`)}'`
  return parts.join(' ')
}

function itemDuration(payload: Record<string, unknown>): number | undefined {
  const started = payload['started_at_ms']
  const completed = payload['completed_at_ms']
  return typeof started === 'number' && typeof completed === 'number' && completed >= started ? completed - started : undefined
}

// Mirrors the live `codex exec --json` mapping in the renderer so a restored
// turn renders the same "Worked for …" activity it showed while running.
function activityBlocks(item: Record<string, unknown>, payload: Record<string, unknown>, fallbackId: string): ContentBlock[] {
  // Results pair with calls by id, so id-less items need a unique stand-in.
  const id = typeof item['id'] === 'string' && item['id'] ? item['id'] : fallbackId
  const duration = itemDuration(payload)
  const timing = duration === undefined ? {} : { duration_ms: duration }
  switch (item['type']) {
    case 'Reasoning': {
      const summary = Array.isArray(item['summary_text']) ? item['summary_text'].filter((part): part is string => typeof part === 'string') : []
      const text = summary.join('\n\n')
      return text.trim() ? [{ type: 'thinking', thinking: text }] : []
    }
    case 'CommandExecution': {
      const exitCode = typeof item['exit_code'] === 'number' ? item['exit_code'] : null
      return [
        { type: 'tool_use', id, name: 'Bash', input: { command: commandText(item['command']) } },
        {
          type: 'tool_result', tool_use_id: id, content: item['aggregated_output'] ?? '',
          is_error: item['status'] === 'failed' || (exitCode !== null && exitCode !== 0),
          ...(exitCode !== null ? { exit_code: exitCode } : {}),
          ...timing,
        },
      ]
    }
    case 'FileChange': {
      const changes = record(item['changes']) ?? {}
      return Object.entries(changes).flatMap(([file, rawChange], index): ContentBlock[] => {
        const change = record(rawChange) ?? {}
        const kind = String(change['type'] ?? change['kind'] ?? '').toLowerCase()
        const name = kind === 'add' ? 'Create' : kind === 'delete' ? 'Delete' : 'Edit' // i18n-ignore: tool names
        const changeId = `${id}:${index}`
        return [
          { type: 'tool_use', id: changeId, name, input: { file_path: file, change } },
          { type: 'tool_result', tool_use_id: changeId, content: item['status'] ?? 'completed', is_error: item['status'] === 'failed', ...timing },
        ]
      })
    }
    case 'McpToolCall': {
      const result = record(item['result'])
      return [
        { type: 'tool_use', id, name: `mcp__${String(item['server'] ?? 'codex')}__${String(item['tool'] ?? 'tool')}`, input: item['arguments'] ?? {} },
        {
          type: 'tool_result', tool_use_id: id, content: result?.['content'] ?? item['result'] ?? '',
          is_error: item['status'] === 'failed' || result?.['isError'] === true,
          ...timing,
        },
      ]
    }
    case 'ImageView':
      return [
        { type: 'tool_use', id, name: 'Read', input: { file_path: localPath(item['path']) } },
        { type: 'tool_result', tool_use_id: id, content: '' },
      ]
    default:
      return []
  }
}

function transcriptEvent(
  record: Record<string, unknown>,
  uuid: string,
  role: TranscriptEvent['role'],
  content: ContentBlock[],
  systemSubtype: string | null = null,
): TranscriptEvent {
  return {
    uuid,
    parentUuid: null,
    timestamp: typeof record['timestamp'] === 'string' ? record['timestamp'] : '',
    kind: role === 'system' ? 'system' : role === 'user' ? 'user' : 'assistant',
    role,
    isMeta: false,
    isSidechain: false,
    model: null,
    content,
    parentToolUseId: null,
    systemSubtype,
  }
}

export function normalizeCodexTranscriptEvent(raw: unknown, fallbackId: string): TranscriptEvent | null {
  const line = record(raw)
  if (!line || line['type'] !== 'event_msg') return null
  const payload = record(line['payload'])
  if (!payload) return null
  // Matches the marker the renderer adds on Stop, so the turn keeps its
  // "You stopped after …" footer after a reload.
  if (payload['type'] === 'turn_aborted' && payload['reason'] === 'interrupted') {
    return transcriptEvent(line, fallbackId, 'system', [{ type: 'text', text: t('harness.transcript.interrupted') }], 'interrupted')
  }
  const message = conversationalMessage(payload)
  if (message) {
    const content = textContent(message.content)
    return content.length ? transcriptEvent(line, fallbackId, message.role, content) : null
  }
  const item = payload['type'] === 'item_completed' ? record(payload['item']) : null
  if (!item) return null
  const blocks = activityBlocks(item, payload, fallbackId)
  return blocks.length ? transcriptEvent(line, fallbackId, 'assistant', blocks) : null
}

export async function findRollout(root: string, sessionId: string): Promise<string | null> {
  if (!/^[a-zA-Z0-9-]+$/.test(sessionId)) return null
  const suffix = `-${sessionId}.jsonl`
  async function visit(dir: string, depth: number): Promise<string | null> {
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch {
      return null
    }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith(suffix)) return path.join(dir, entry.name)
    }
    if (depth >= 3) return null
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const found = await visit(path.join(dir, entry.name), depth + 1)
      if (found) return found
    }
    return null
  }
  return visit(root, 0)
}

export async function readCodexTranscript(
  sessionsRoot: string,
  projectPath: string | null,
  sessionId: string,
  importCwd?: string,
): Promise<SessionTranscript | null> {
  const filePath = await findRollout(sessionsRoot, sessionId)
  if (!filePath) return null
  const stat = await fs.promises.stat(filePath)
  const events: TranscriptEvent[] = []
  const versions = new Set<string>()
  let gitBranch: string | null = null
  let pendingUserImages: ContentBlock[] = []
  let verified = false
  let ordinal = 0
  const lines = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  })
  for await (const line of lines) {
    if (!line.trim()) continue
    let parsed: unknown
    try { parsed = JSON.parse(line) } catch { continue }
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>
      if (record['type'] === 'session_meta' && record['payload'] && typeof record['payload'] === 'object') {
        const meta = record['payload'] as Record<string, unknown>
        if (importCwd && !verified) {
          if (meta['id'] !== sessionId || typeof meta['cwd'] !== 'string' || !path.isAbsolute(meta['cwd']) ||
              canonicalPath(meta['cwd']) !== canonicalPath(importCwd)) return null
          verified = true
        }
        if (typeof meta['cli_version'] === 'string') versions.add(meta['cli_version'])
        const git = meta['git'] && typeof meta['git'] === 'object' ? meta['git'] as Record<string, unknown> : null
        if (typeof git?.['branch'] === 'string') gitBranch = git['branch']
      }
    }
    const persistedImages = codexImagesFromResponseItem(parsed)
    if (persistedImages.length > 0) pendingUserImages.push(...persistedImages)
    const event = normalizeCodexTranscriptEvent(parsed, `${sessionId}:${ordinal++}`)
    if (event) {
      if (event.role === 'user' && pendingUserImages.length > 0) {
        event.content = [...pendingUserImages, ...event.content]
        pendingUserImages = []
      }
      events.push(event)
    }
  }
  if (importCwd && !verified) return null
  return {
    id: sessionId,
    path: filePath,
    projectPath,
    gitBranch,
    versions: [...versions],
    events,
    lastActivityAt: stat.mtimeMs,
  }
}
