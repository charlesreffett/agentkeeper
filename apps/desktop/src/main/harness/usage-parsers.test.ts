import { describe, expect, it } from 'vitest'
import { parseClaudeUsageLine } from './claude-usage'
import { parseCodexUsageLine } from './codex-usage'

describe('parseClaudeUsageLine', () => {
  const line = (usage: Record<string, unknown>, model = 'claude-opus-5-5') => JSON.stringify({
    type: 'assistant',
    timestamp: '2026-12-08T03:51:22.118Z',
    sessionId: 's1',
    requestId: 'req_1',
    cwd: '/repo',
    message: { id: 'msg_1', model, usage },
  })

  it('splits cache writes by TTL and keys by message and request', () => {
    const [r] = parseClaudeUsageLine(line({
      input_tokens: 2,
      cache_creation_input_tokens: 100,
      cache_read_input_tokens: 50,
      output_tokens: 10,
      cache_creation: { ephemeral_1h_input_tokens: 60, ephemeral_5m_input_tokens: 40 },
    }))
    expect(r).toMatchObject({ uncachedInput: 2, cacheRead: 50, cacheWrite5m: 40, cacheWrite1h: 60, output: 10, dedupeKey: 'claude:msg_1:req_1', sessionId: 's1', cwd: '/repo' })
  })

  it('emits advisor iterations as separate model records', () => {
    const records = parseClaudeUsageLine(line({
      input_tokens: 1,
      output_tokens: 1,
      iterations: [{ type: 'message' }, { type: 'advisor_message', model: 'claude-fable-5-2', input_tokens: 7, output_tokens: 3 }],
    }))
    expect(records.map((r) => r.model)).toEqual(['claude-opus-5-5', 'claude-fable-5-2'])
    expect(records[1]).toMatchObject({ uncachedInput: 7, output: 3, dedupeKey: 'claude:msg_1:req_1:advisor:1' })
  })

  it('skips synthetic placeholders and non-assistant lines', () => {
    expect(parseClaudeUsageLine(line({ input_tokens: 1 }, '<synthetic>'))).toEqual([])
    expect(parseClaudeUsageLine(JSON.stringify({ type: 'user', message: { usage: {} } }))).toEqual([])
    expect(parseClaudeUsageLine('not json')).toEqual([])
  })
})

describe('parseCodexUsageLine', () => {
  const meta = JSON.stringify({ timestamp: '2026-12-08T01:32:47.857Z', type: 'session_meta', payload: { id: 'thread-1', cwd: '/repo' } })
  const turn = JSON.stringify({ timestamp: '2026-12-08T01:32:49.046Z', type: 'turn_context', payload: { model: 'gpt-6.1-sol', cwd: '/repo' } })
  const usage = { input_tokens: 1000, cached_input_tokens: 400, cache_write_input_tokens: 0, output_tokens: 50, reasoning_output_tokens: 20, total_tokens: 1050 }

  it('carries session and model context and subtracts cached input', () => {
    const state = {}
    parseCodexUsageLine(meta, state)
    parseCodexUsageLine(turn, state)
    const [r] = parseCodexUsageLine(JSON.stringify({
      timestamp: '2026-12-08T01:32:53.500Z', type: 'token_usage_record', payload: { response_id: 'resp_1', usage },
    }), state)
    expect(r).toMatchObject({ model: 'gpt-6.1-sol', sessionId: 'thread-1', cwd: '/repo', uncachedInput: 600, cacheRead: 400, output: 50, reasoning: 20, dedupeKey: 'codex:resp_1' })
  })

  it('ignores token_count once per-response records are present', () => {
    const state = {}
    parseCodexUsageLine(meta, state)
    parseCodexUsageLine(turn, state)
    parseCodexUsageLine(JSON.stringify({ timestamp: '2026-12-08T01:32:53.500Z', type: 'token_usage_record', payload: { response_id: 'r', usage } }), state)
    const countLine = JSON.stringify({ timestamp: '2026-12-08T01:32:53.634Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage, last_token_usage: usage } } })
    expect(parseCodexUsageLine(countLine, state)).toEqual([])
  })

  it('falls back to token_count deltas and skips repeated totals', () => {
    const state = {}
    parseCodexUsageLine(meta, state)
    parseCodexUsageLine(turn, state)
    const countLine = JSON.stringify({ timestamp: '2026-12-08T01:32:53.634Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage, last_token_usage: usage } } })
    expect(parseCodexUsageLine(countLine, state)).toHaveLength(1)
    expect(parseCodexUsageLine(countLine, state)).toEqual([])
  })
})
