import type { HarnessUsageReader, HarnessUsageRecord } from '@agentkeeper/core'

// Claude Code writes this model for local placeholders that never reached the API.
const SYNTHETIC_MODEL = '<synthetic>'

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function record(obj: unknown): Record<string, unknown> | null {
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj as Record<string, unknown> : null
}

function cacheWrites(usage: Record<string, unknown>): { cacheWrite5m: number; cacheWrite1h: number } {
  const total = count(usage['cache_creation_input_tokens'])
  const split = record(usage['cache_creation'])
  if (!split) return { cacheWrite5m: total, cacheWrite1h: 0 }
  const oneHour = count(split['ephemeral_1h_input_tokens'])
  return { cacheWrite5m: Math.max(0, total - oneHour), cacheWrite1h: oneHour }
}

export function parseClaudeUsageLine(line: string): HarnessUsageRecord[] {
  let parsed: unknown
  try { parsed = JSON.parse(line) } catch { return [] }
  const entry = record(parsed)
  if (!entry || entry['type'] !== 'assistant') return []
  const message = record(entry['message'])
  const usage = message && record(message['usage'])
  if (!message || !usage) return []

  const timestampMs = typeof entry['timestamp'] === 'string' ? Date.parse(entry['timestamp']) : NaN
  if (!Number.isFinite(timestampMs)) return []
  const model = typeof message['model'] === 'string' ? message['model'] : ''
  if (!model || model === SYNTHETIC_MODEL) return []

  const messageId = typeof message['id'] === 'string' ? message['id'] : null
  const requestId = typeof entry['requestId'] === 'string' ? entry['requestId'] : null
  const dedupeKey = messageId || requestId ? `claude:${messageId ?? ''}:${requestId ?? ''}` : null
  const sessionId = typeof entry['sessionId'] === 'string' ? entry['sessionId'] : ''
  const cwd = typeof entry['cwd'] === 'string' ? entry['cwd'] : null
  const cost = entry['costUSD']
  const details = record(usage['output_tokens_details'])

  const executor: HarnessUsageRecord = {
    model,
    sessionId,
    timestampMs,
    cwd,
    uncachedInput: count(usage['input_tokens']),
    cacheRead: count(usage['cache_read_input_tokens']),
    ...cacheWrites(usage),
    output: count(usage['output_tokens']),
    // Thinking is already folded into output_tokens; tracked for display only.
    reasoning: count(details?.['thinking_tokens']),
    reportedCostUsd: typeof cost === 'number' && Number.isFinite(cost) ? cost : null,
    dedupeKey,
  }

  // Top-level usage is the executor's alone; advisor calls run on another model
  // and appear only in `iterations`, so each becomes its own record.
  const out = [executor]
  const iterations = Array.isArray(usage['iterations']) ? usage['iterations'] : []
  iterations.forEach((raw, index) => {
    const advisor = record(raw)
    if (!advisor || advisor['type'] !== 'advisor_message') return
    const advisorModel = typeof advisor['model'] === 'string' ? advisor['model'] : ''
    if (!advisorModel || advisorModel === SYNTHETIC_MODEL) return
    out.push({
      model: advisorModel,
      sessionId,
      timestampMs,
      cwd,
      uncachedInput: count(advisor['input_tokens']),
      cacheRead: count(advisor['cache_read_input_tokens']),
      ...cacheWrites(advisor),
      output: count(advisor['output_tokens']),
      reasoning: 0,
      reportedCostUsd: null,
      dedupeKey: dedupeKey ? `${dedupeKey}:advisor:${index}` : null,
    })
  })
  return out
}

export function claudeUsageReader(root: () => string): HarnessUsageReader {
  return {
    roots: () => [root()],
    markers: ['"usage"'],
    parseLine: (line) => parseClaudeUsageLine(line),
  }
}
