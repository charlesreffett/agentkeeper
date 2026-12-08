import type { HarnessUsageReader, HarnessUsageRecord } from '@agentkeeper/core'

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function record(obj: unknown): Record<string, unknown> | null {
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj as Record<string, unknown> : null
}

interface CodexFileState {
  sessionId?: string
  cwd?: string
  model?: string
  /** Set once a `token_usage_record` is seen; the file then ignores the
   *  coarser `token_count` events, which would count the same calls again. */
  perResponse?: boolean
  lastTotal?: number
}

function toRecord(usage: Record<string, unknown>, state: CodexFileState, timestampMs: number, dedupeKey: string | null): HarnessUsageRecord | null {
  if (!state.model) return null
  // OpenAI semantics: input_tokens includes cached reads.
  const input = count(usage['input_tokens'])
  const cacheRead = Math.min(input, count(usage['cached_input_tokens']))
  const cacheWrite = count(usage['cache_write_input_tokens'])
  return {
    model: state.model,
    sessionId: state.sessionId ?? '',
    timestampMs,
    cwd: state.cwd ?? null,
    uncachedInput: Math.max(0, input - cacheRead - cacheWrite),
    cacheRead,
    cacheWrite5m: cacheWrite,
    cacheWrite1h: 0,
    output: count(usage['output_tokens']),
    reasoning: count(usage['reasoning_output_tokens']),
    reportedCostUsd: null,
    dedupeKey,
  }
}

export function parseCodexUsageLine(line: string, rawState: Record<string, unknown>): HarnessUsageRecord[] {
  const state = rawState as CodexFileState
  let parsed: unknown
  try { parsed = JSON.parse(line) } catch { return [] }
  const entry = record(parsed)
  const payload = entry && record(entry['payload'])
  if (!entry || !payload) return []
  const timestampMs = typeof entry['timestamp'] === 'string' ? Date.parse(entry['timestamp']) : NaN

  switch (entry['type']) {
    case 'session_meta': {
      const id = payload['session_id'] ?? payload['id']
      if (typeof id === 'string') state.sessionId = id
      if (typeof payload['cwd'] === 'string') state.cwd = payload['cwd']
      return []
    }
    case 'turn_context': {
      if (typeof payload['model'] === 'string') state.model = payload['model']
      if (typeof payload['cwd'] === 'string') state.cwd = payload['cwd']
      return []
    }
    case 'token_usage_record': {
      state.perResponse = true
      const usage = record(payload['usage'])
      if (!usage || !Number.isFinite(timestampMs)) return []
      const responseId = typeof payload['response_id'] === 'string' ? payload['response_id'] : null
      const out = toRecord(usage, state, timestampMs, responseId ? `codex:${responseId}` : null)
      return out ? [out] : []
    }
    case 'event_msg': {
      // Older Codex builds only log cumulative token_count events.
      if (payload['type'] !== 'token_count' || state.perResponse) return []
      const info = record(payload['info'])
      const total = info && record(info['total_token_usage'])
      const last = info && record(info['last_token_usage'])
      if (!total || !last || !Number.isFinite(timestampMs)) return []
      const totalTokens = count(total['total_tokens'])
      // Rate-limit-only refreshes repeat the previous totals.
      if (totalTokens === state.lastTotal) return []
      state.lastTotal = totalTokens
      const key = state.sessionId ? `codex:${state.sessionId}:${totalTokens}` : null
      const out = toRecord(last, state, timestampMs, key)
      return out ? [out] : []
    }
    default:
      return []
  }
}

export function codexUsageReader(root: () => string): HarnessUsageReader {
  return {
    roots: () => [root()],
    markers: ['"session_meta"', '"turn_context"', '"token_usage_record"', '"token_count"'],
    parseLine: parseCodexUsageLine,
  }
}
