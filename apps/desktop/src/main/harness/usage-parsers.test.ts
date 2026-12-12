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

describe('claude limits', () => {
  it('maps get_usage windows and explains unavailable limits', async () => {
    const { claudeLimitsFromUsage } = await import('./claude-limits')
    const snap = claudeLimitsFromUsage({
      subscription_type: 'max',
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: 42, resets_at: '2026-12-08T15:00:00Z' },
        seven_day: { utilization: 10, resets_at: null },
        model_scoped: [{ display_name: 'Fable', utilization: 7, resets_at: null }],
      },
    }, 1)
    expect(snap).toMatchObject({ available: true, plan: 'Max' })
    expect(snap.windows.map((w) => [w.id, w.usedPercent])).toEqual([['five_hour', 42], ['seven_day', 10], ['model_fable', 7]])
    expect(claudeLimitsFromUsage({ subscription_type: null, rate_limits_available: false, rate_limits: null }).available).toBe(false)
  })

  it('applies streamed events as 0–1 fractions to one window', async () => {
    const { applyClaudeRateLimitEvent } = await import('./claude-limits')
    const base = { available: true, plan: 'Pro', windows: [{ id: 'seven_day', label: 'Weekly', usedPercent: 5, windowMinutes: 10080, resetsAt: null }], capturedAt: 0 }
    const next = applyClaudeRateLimitEvent(base, { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.5, resetsAt: 100 }, 1)
    expect(next?.windows.map((w) => [w.id, w.usedPercent, w.resetsAt])).toEqual([['seven_day', 5, null], ['five_hour', 50, 100_000]])
    expect(applyClaudeRateLimitEvent(base, { status: 'allowed', rateLimitType: 'overage', utilization: 0.2 })).toBe(base)
  })
})

describe('codexLimitsFromRateLimits', () => {
  it('labels windows by length and converts reset seconds', async () => {
    const { codexLimitsFromRateLimits } = await import('./codex-usage')
    const snap = codexLimitsFromRateLimits({
      primary: { used_percent: 16, window_minutes: 300, resets_at: 1796707262 },
      secondary: { used_percent: 3, window_minutes: 10080, resets_at: 1797294205 },
      plan_type: 'plus',
    }, 1)
    expect(snap).toMatchObject({ available: true, plan: 'Plus' })
    expect(snap?.windows.map((w) => [w.label, w.usedPercent, w.resetsAt])).toEqual([['5-hour', 16, 1796707262000], ['Weekly', 3, 1797294205000]])
  })
})

describe('codexLimitsFromAppServer', () => {
  it('prefers the codex limit and maps camelCase windows', async () => {
    const { codexLimitsFromAppServer } = await import('./codex-usage')
    const window = (usedPercent: number, windowDurationMins: number, resetsAt: number) => ({ usedPercent, windowDurationMins, resetsAt })
    const snap = codexLimitsFromAppServer({
      rateLimits: { limitId: 'premium', primary: null, secondary: null, planType: 'plus' },
      rateLimitsByLimitId: { codex: { limitId: 'codex', primary: window(0, 300, 1797071326), secondary: window(12, 10080, 1797658126), planType: 'plus' } },
    }, 1)
    expect(snap).toMatchObject({ available: true, plan: 'Plus', capturedAt: 1 })
    expect(snap?.windows.map((w) => [w.label, w.usedPercent, w.resetsAt])).toEqual([['5-hour', 0, 1797071326000], ['Weekly', 12, 1797658126000]])
  })

  it('reports no limits when the login has none', async () => {
    const { codexLimitsFromAppServer } = await import('./codex-usage')
    expect(codexLimitsFromAppServer({ rateLimits: { primary: null, secondary: null } }, 1)).toMatchObject({ available: false, windows: [] })
    expect(codexLimitsFromAppServer({}, 1)).toBeNull()
  })
})
