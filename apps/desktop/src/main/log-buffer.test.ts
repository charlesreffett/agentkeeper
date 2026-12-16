import { expect, it } from 'vitest'
import { installLogCapture, LogBuffer } from './log-buffer'
import { redactText, redactValue, registerSecret } from './remote/redact'

it('keeps the newest entries and filters them', () => {
  const buffer = new LogBuffer(3)
  buffer.push('info', '[agent] one', 1)
  buffer.push('warn', '[agent] two', 2)
  buffer.push('error', 'three', 3)
  buffer.push('debug', '[orchestrator] four', 4)
  expect(buffer.query().map((e) => [e.source, e.message])).toEqual([['agent', 'two'], ['main', 'three'], ['orchestrator', 'four']])
  expect(buffer.query({ level: 'warn' }).map((e) => e.message)).toEqual(['two', 'three'])
  expect(buffer.query({ since: 3 }).map((e) => e.message)).toEqual(['four'])
  expect(buffer.query({ filter: 'AGENT' }).map((e) => e.message)).toEqual(['two'])
  expect(buffer.query({ limit: 1 }).map((e) => e.message)).toEqual(['four'])
})

it('captures console output, including errors, and still prints it', () => {
  const buffer = new LogBuffer()
  const printed: unknown[][] = []
  const target = { ...console, log: (...a: unknown[]) => { printed.push(a) }, error: (...a: unknown[]) => { printed.push(a) } } as Console
  const restore = installLogCapture(buffer, target)
  target.log('[agent] started', { id: 1 })
  target.error('[main] uncaughtException:', new Error('boom'))
  restore()
  target.log('after')
  expect(printed).toHaveLength(3)
  const [first, second] = buffer.query()
  expect(first).toMatchObject({ level: 'info', source: 'agent', message: 'started { id: 1 }' })
  expect(second).toMatchObject({ level: 'error', source: 'main' })
  expect(second!.message).toContain('boom')
  expect(buffer.query()).toHaveLength(2)
})

it('redacts secrets in text', () => {
  const buffer = new LogBuffer()
  buffer.push('info', 'Authorization: Bearer abcdefghijklmnop')
  expect(buffer.query()[0]!.message).not.toContain('abcdefghijklmnop')
  registerSecret('hunter2-exact')
  for (const [text, secret] of [
    [`key sk-ant-api03-${'x'.repeat(30)}`, 'x'.repeat(30)],
    [`ghp_${'a'.repeat(36)}`, 'a'.repeat(36)],
    [`akr_${'b'.repeat(43)}`, 'b'.repeat(43)],
    ['API_TOKEN=supersecretvalue', 'supersecretvalue'],
    ['{"clientSecret": "supersecretvalue"}', 'supersecretvalue'],
    ['postgres://me:supersecretvalue@db/x', 'supersecretvalue'],
    ['-----BEGIN PRIVATE KEY-----\nMIGH\n-----END PRIVATE KEY-----', 'MIGH'],
    ['value hunter2-exact here', 'hunter2-exact'],
  ] as const) expect(redactText(text)).not.toContain(secret)
  for (const plain of ['used 1200 tokens', 'inputTokens: 1200', 'the secret is out', 'token: see docs']) expect(redactText(plain)).toBe(plain)
})

it('redacts sensitive fields and opaque maps in structures', () => {
  expect(redactValue({
    apiKey: 'plain', nested: [{ password: 'p', inputTokens: 5 }], env: { FOO: 'bar' }, headers: { 'X-Key': 'v' }, secretKey: '', name: 'ok',
  })).toEqual({
    apiKey: '[redacted]', nested: [{ password: '[redacted]', inputTokens: 5 }], env: { FOO: '[redacted]' }, headers: { 'X-Key': '[redacted]' }, secretKey: '', name: 'ok',
  })
})

it('redacts long unbroken text in linear time', { timeout: 30_000 }, () => {
  const fastest = (text: string) => Math.min(...[1, 2, 3].map(() => {
    const started = performance.now()
    redactText(text)
    return performance.now() - started
  }))
  // Growth rather than a time limit, so a slow machine can't fail it: 8 times
  // the text takes about 8 times as long, or 64 times if a pattern is quadratic.
  for (const unit of ['a', 'a.', 'token', ' ', 'http', '"x":']) {
    const small = Math.max(fastest(unit.repeat(20_000)), 2)
    expect(fastest(unit.repeat(160_000)) / small, JSON.stringify(unit)).toBeLessThan(24)
  }
})
