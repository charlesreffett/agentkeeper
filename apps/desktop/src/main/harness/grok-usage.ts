import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { HarnessAuthDetail, HarnessLimitSnapshot, HarnessUsageReader, HarnessUsageRecord } from '@agentkeeper/core'
import { t } from '../translate'

/** Grok reports cost in ticks: 10^10 per US dollar. */
const TICKS_PER_USD = 10_000_000_000

export function grokHome(): string {
  return process.env['GROK_HOME'] || path.join(os.homedir(), '.grok')
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function record(obj: unknown): Record<string, unknown> | null {
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj as Record<string, unknown> : null
}

/** Sessions live at `<home>/sessions/<encodeURIComponent(cwd)>/<sessionId>/updates.jsonl`. */
export function grokFileState(file: string): Record<string, unknown> {
  const sessionDir = path.dirname(file)
  let cwd: string | null = null
  try {
    cwd = decodeURIComponent(path.basename(path.dirname(sessionDir)))
  } catch { /* malformed folder name: leave the cwd unknown */ }
  return { sessionId: path.basename(sessionDir), cwd }
}

export function parseGrokUsageLine(line: string, state: Record<string, unknown>): HarnessUsageRecord[] {
  let parsed: unknown
  try { parsed = JSON.parse(line) } catch { return [] }
  const entry = record(parsed)
  const params = entry && record(entry['params'])
  const update = params && record(params['update'])
  if (!update || update['sessionUpdate'] !== 'turn_completed') return []
  const usage = record(update['usage'])
  if (!usage) return []

  const meta = record(params!['_meta'])
  const timestampMs = typeof meta?.['agentTimestampMs'] === 'number'
    ? meta['agentTimestampMs']
    : typeof entry!['timestamp'] === 'number' ? entry!['timestamp'] * 1000 : NaN
  if (!Number.isFinite(timestampMs)) return []

  const sessionId = typeof params!['sessionId'] === 'string' ? params!['sessionId'] : String(state['sessionId'] ?? '')
  const promptId = typeof update['prompt_id'] === 'string' ? update['prompt_id'] : null
  const cwd = typeof state['cwd'] === 'string' ? state['cwd'] : null

  // One turn can call several models; modelUsage splits it. Fall back to the
  // turn totals only when the split is missing.
  const perModel = record(usage['modelUsage'])
  const entries: Array<[string, Record<string, unknown>]> = perModel
    ? Object.entries(perModel).flatMap(([model, u]) => (record(u) ? [[model, record(u)!] as [string, Record<string, unknown>]] : []))
    : []
  if (!entries.length) {
    const model = typeof state['model'] === 'string' ? state['model'] : 'grok'
    entries.push([model, usage])
  }

  return entries.map(([model, u]) => {
    // Grok's inputTokens include cache reads and writes, as with Codex.
    const input = count(u['inputTokens'])
    const cacheRead = Math.min(input, count(u['cachedReadTokens']))
    const cacheWrite = Math.min(input - cacheRead, count(u['cacheCreationTokens']))
    const ticks = u['costUsdTicks']
    return {
      model,
      sessionId,
      timestampMs,
      cwd,
      uncachedInput: input - cacheRead - cacheWrite,
      cacheRead,
      cacheWrite5m: cacheWrite,
      cacheWrite1h: 0,
      output: count(u['outputTokens']),
      reasoning: count(u['reasoningTokens']),
      reportedCostUsd: typeof ticks === 'number' && Number.isFinite(ticks) ? ticks / TICKS_PER_USD : null,
      dedupeKey: promptId ? `grok:${sessionId}:${promptId}:${model}` : null,
    }
  })
}

export function grokUsageReader(): HarnessUsageReader {
  return {
    roots: () => [path.join(grokHome(), 'sessions')],
    markers: ['"turn_completed"'],
    includeFile: (file) => path.basename(file) === 'updates.jsonl',
    initState: grokFileState,
    parseLine: parseGrokUsageLine,
  }
}

/** Grok refreshes its own tokens, so an entry in auth.json means signed in;
 *  only its absence proves the opposite. */
export function grokAuthDetail(home = grokHome()): HarnessAuthDetail {
  let accounts: Array<Record<string, unknown>> = []
  try {
    const data = record(JSON.parse(fs.readFileSync(path.join(home, 'auth.json'), 'utf8')))
    accounts = data ? Object.values(data).flatMap((v) => (record(v) ? [record(v)!] : [])) : []
  } catch { /* missing or unreadable: treated as signed out */ }
  const account = accounts.find((a) => typeof a['refresh_token'] === 'string' || typeof a['key'] === 'string')
  if (!account) return { type: 'cli', status: 'unauthenticated', detail: t('harness.auth.notSignedInGrok') }
  const email = typeof account['email'] === 'string' ? account['email'] : null
  return { type: 'cli', status: 'authenticated', detail: email ? t('harness.auth.signedInAs', { account: email }) : t('harness.auth.signedInGrok') }
}

/** Not wired: `grok usage --json` is the intended source, but it still
 *  refuses outside the Grok app ("can't show your plan's usage here yet"),
 *  even with a leader running. Once it answers, map its JSON here and set
 *  `readLimits: readGrokLimits` on grokHarness so the card appears. */
export async function readGrokLimits(_runCLI: (args: string[]) => Promise<string>): Promise<HarnessLimitSnapshot> {
  throw new Error(t('errors.grokUsage.grokDoesNotReportPlanLimits'))
}
