import { describe, expect, it } from 'vitest'
import { classifyHarnessFailure, reconnectDelayMs } from './harness-failure'

describe('classifyHarnessFailure', () => {
  it.each([
    "Harness exited with code 1: You've hit your usage limit. Upgrade to Pro or try again at 3:12 PM.",
    'API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}}',
    'insufficient_quota: You exceeded your current quota',
    'Your credit balance is too low to access the Anthropic API.',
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

  it('does not retry a missing binary', () => {
    expect(classifyHarnessFailure(new Error('Codex binary not found — install `codex`'))).toMatchObject({ kind: 'config', retryable: false })
  })

  it('retries crashes and dropped connections', () => {
    expect(classifyHarnessFailure(new Error('Harness exited with signal SIGKILL'))).toMatchObject({ kind: 'transient', retryable: true })
    expect(classifyHarnessFailure('socket hang up')).toMatchObject({ kind: 'transient', retryable: true })
  })

  it('backs off exponentially up to 30s', () => {
    expect([0, 1, 2, 10].map(reconnectDelayMs)).toEqual([500, 1000, 2000, 30_000])
  })
})
