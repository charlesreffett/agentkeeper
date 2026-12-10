import { describe, expect, it } from 'vitest'
import { classifyHarnessFailure, harnessResultFailure, reconnectDelayMs } from './harness-failure'

describe('classifyHarnessFailure', () => {
  it.each([
    "Harness exited with code 1: You've hit your usage limit. Upgrade to Pro or try again at 3:12 PM.",
    'insufficient_quota: You exceeded your current quota',
    'Your credit balance is too low to access the Anthropic API.',
    "You've hit your limit · resets 3pm (America/Los_Angeles)",
    '5-hour limit reached ∙ resets 9am',
  ])('does not retry usage limits: %s', (message) => {
    const failure = classifyHarnessFailure(new Error(message))
    expect(failure.kind).toBe('usage_limit')
    expect(failure.retryable).toBe(false)
    expect(failure.message).toContain(message.slice(0, 40))
  })

  it.each([
    'Not logged in — run `codex login`',
    'API Error: 401 invalid x-api-key',
  ])('does not retry auth failures: %s', (message) => {
    expect(classifyHarnessFailure(new Error(message))).toMatchObject({ kind: 'auth', retryable: false })
  })

  it('does not mistake a context-window limit for a plan limit', () => {
    expect(classifyHarnessFailure(new Error('Context limit reached · /compact or /clear to continue')).kind).not.toBe('usage_limit')
  })

  it('does not retry a missing binary', () => {
    expect(classifyHarnessFailure(new Error('Codex binary not found — install `codex`'))).toMatchObject({ kind: 'config', retryable: false })
  })

  it('retries crashes and dropped connections', () => {
    expect(classifyHarnessFailure(new Error('Harness exited with signal SIGKILL'))).toMatchObject({ kind: 'transient', retryable: true })
    expect(classifyHarnessFailure('socket hang up')).toMatchObject({ kind: 'transient', retryable: true })
  })

  it.each([
    'API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}}',
    'Too many requests — rate limit exceeded',
    'The rate limit has been reached; retry later',
  ])('retries temporary provider throttling: %s', (message) => {
    expect(classifyHarnessFailure(new Error(message))).toMatchObject({ kind: 'transient', retryable: true })
  })

  it('backs off exponentially up to 30s', () => {
    expect([0, 1, 2, 10].map(reconnectDelayMs)).toEqual([500, 1000, 2000, 30_000])
  })
})

describe('harnessResultFailure', () => {
  it('extracts Claude SDK result errors', () => {
    expect(harnessResultFailure({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      errors: ["You've hit your usage limit."],
    })).toBe("You've hit your usage limit.")
  })

  it('reads the result text of an errored success result', () => {
    expect(harnessResultFailure({
      type: 'result',
      subtype: 'success',
      is_error: true,
      result: "You've hit your limit · resets 3pm",
    })).toBe("You've hit your limit · resets 3pm")
  })

  it('ignores successful results', () => {
    expect(harnessResultFailure({ type: 'result', subtype: 'success', is_error: false })).toBeUndefined()
  })
})
