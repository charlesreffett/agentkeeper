import fs from 'node:fs'
import path from 'node:path'
import type { HarnessLimitSnapshot, HarnessLimitWindow, HarnessUsageReader, HarnessUsageRecord } from '@agentkeeper/core'
import { jsonLines, spawnHarnessProcess } from './cli-process'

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

function windowLabel(minutes: number | null): string {
  if (minutes === 300) return '5-hour'
  if (minutes === 10080) return 'Weekly'
  if (minutes === null) return 'Usage limit'
  return minutes % 1440 === 0 ? `${minutes / 1440}-day` : `${Math.round(minutes / 60)}-hour`
}

export function codexLimitsFromRateLimits(raw: unknown, capturedAt: number): HarnessLimitSnapshot | null {
  const limits = record(raw)
  if (!limits) return null
  const windows: HarnessLimitWindow[] = []
  for (const id of ['primary', 'secondary'] as const) {
    const w = record(limits[id])
    if (!w || typeof w['used_percent'] !== 'number') continue
    const minutes = typeof w['window_minutes'] === 'number' ? w['window_minutes'] : null
    windows.push({
      id,
      label: windowLabel(minutes),
      usedPercent: w['used_percent'],
      windowMinutes: minutes,
      resetsAt: typeof w['resets_at'] === 'number' ? w['resets_at'] * 1000 : null,
    })
  }
  const plan = typeof limits['plan_type'] === 'string' ? limits['plan_type'] : null
  return {
    available: windows.length > 0,
    reason: windows.length ? undefined : 'Codex did not report plan limits for this login.',
    plan: plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : null,
    windows,
    capturedAt,
  }
}

/** Maps an app-server `account/rateLimits/read` result onto the rollout-log
 *  shape so both sources share one window mapping. */
export function codexLimitsFromAppServer(result: unknown, capturedAt: number): HarnessLimitSnapshot | null {
  const r = record(result)
  const limits = record(record(r?.['rateLimitsByLimitId'])?.['codex']) ?? record(r?.['rateLimits'])
  if (!limits) return null
  const window = (raw: unknown) => {
    const w = record(raw)
    return w && { used_percent: w['usedPercent'], window_minutes: w['windowDurationMins'], resets_at: w['resetsAt'] }
  }
  return codexLimitsFromRateLimits({
    primary: window(limits['primary']),
    secondary: window(limits['secondary']),
    plan_type: limits['planType'],
  }, capturedAt)
}

const APP_SERVER_TIMEOUT_MS = 20_000

/** Asks the Codex app server for the account's current limits. Unlike the
 *  rollout logs this sees server-side changes such as early resets, without
 *  starting a thread or spending tokens. */
export async function requestCodexRateLimits(bin: string, env: Record<string, string>, timeoutMs = APP_SERVER_TIMEOUT_MS): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const child = spawnHarnessProcess(bin, ['app-server'], { env, signal: controller.signal })
  let spawnError: Error | null = null
  child.on('error', (error) => { spawnError ??= error })
  child.stderr.resume()
  const send = (message: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  try {
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'agentkeeper', version: '0' } } })
    for await (const raw of jsonLines(child.stdout)) {
      const message = record(raw)
      if (!message || (message['id'] !== 1 && message['id'] !== 2)) continue
      const error = record(message['error'])
      if (error) throw new Error(typeof error['message'] === 'string' ? error['message'] : 'Codex rejected the request.')
      if (message['id'] === 2) return message['result']
      send({ method: 'initialized' })
      send({ id: 2, method: 'account/rateLimits/read' })
    }
    if (controller.signal.aborted) throw new Error('Codex did not report plan limits in time.')
    throw spawnError ?? new Error('Codex app-server exited before reporting plan limits.')
  } finally {
    clearTimeout(timer)
    child.kill()
  }
}

const TAIL_BYTES = 512 * 1024

/** Fallback for Codex builds without the app-server read: rollout files only
 *  record limits as calls happen, so this can lag server-side resets. */
export async function readCodexLimits(root: string): Promise<HarnessLimitSnapshot> {
  const unavailable = (reason: string): HarnessLimitSnapshot => ({ available: false, reason, windows: [], capturedAt: Date.now() })
  let files: string[]
  try {
    files = (await fs.promises.readdir(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.jsonl'))
  } catch {
    return unavailable('No Codex sessions found.')
  }
  const stats = await Promise.all(files.map(async (rel) => {
    const file = path.join(root, rel)
    try { return { file, stat: await fs.promises.stat(file) } } catch { return null }
  }))
  const newest = stats.filter((s) => s !== null).sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs).slice(0, 5)
  for (const { file, stat } of newest) {
    const start = Math.max(0, stat.size - TAIL_BYTES)
    const handle = await fs.promises.open(file, 'r')
    let text: string
    try {
      const buf = Buffer.alloc(stat.size - start)
      await handle.read(buf, 0, buf.length, start)
      text = buf.toString('utf8')
    } finally {
      await handle.close()
    }
    const lines = text.split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]!
      if (!line.includes('"rate_limits"')) continue
      let entry: Record<string, unknown> | null
      try { entry = record(JSON.parse(line)) } catch { continue }
      const payload = entry && record(entry['payload'])
      const ts = entry && typeof entry['timestamp'] === 'string' ? Date.parse(entry['timestamp']) : NaN
      const snapshot = payload && codexLimitsFromRateLimits(payload['rate_limits'], Number.isFinite(ts) ? ts : stat.mtimeMs)
      if (snapshot?.available) return snapshot
    }
  }
  return unavailable('No recent Codex activity has reported plan limits yet.')
}
