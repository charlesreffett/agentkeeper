import path from 'node:path'
import { getRawSqlite } from '../db/index'
import { harnessRegistry } from '../harness'
import { settingsStore } from '../settings'
import type { UsageGroupBy, UsageGroupRow, UsageSummary, UsageSummaryRequest, UsageTotals } from '../../shared/ipc-contract'
import { usageCutoffMs } from './scanner'

const HOUR_MS = 3_600_000
const SERIES_LIMIT = 6
// Unit separator joins harness and model into one group key (see GROUP_COLUMN.model).
const KEY_SEPARATOR = '\u001f'

const SUM_COLUMNS = `
  SUM(uncached_input) AS uncachedInput, SUM(cache_read) AS cacheRead,
  SUM(cache_write_5m + cache_write_1h) AS cacheWrite, SUM(output) AS output,
  SUM(reasoning) AS reasoning, SUM(requests) AS requests,
  SUM(CASE WHEN reported_cost_usd > 0 THEN reported_cost_usd ELSE computed_cost_usd END) AS costUsd,
  SUM(unpriced_tokens) AS unpricedTokens`

const GROUP_COLUMN: Record<UsageGroupBy, string> = {
  model: 'harness_id || char(31) || model',
  harness: 'harness_id',
  project: 'project_key',
  source: 'source',
  role: 'role_key',
  agency: 'agency_key',
}

interface SumRow {
  uncachedInput: number | null
  cacheRead: number | null
  cacheWrite: number | null
  output: number | null
  reasoning: number | null
  requests: number | null
  costUsd: number | null
  unpricedTokens: number | null
}

function toTotals(row: SumRow | undefined): UsageTotals {
  const t = {
    uncachedInput: row?.uncachedInput ?? 0,
    cacheRead: row?.cacheRead ?? 0,
    cacheWrite: row?.cacheWrite ?? 0,
    output: row?.output ?? 0,
    reasoning: row?.reasoning ?? 0,
    requests: row?.requests ?? 0,
    costUsd: row?.costUsd ?? 0,
    unpricedTokens: row?.unpricedTokens ?? 0,
  }
  return { ...t, processedTokens: t.uncachedInput + t.cacheRead + t.cacheWrite + t.output }
}

function add(into: UsageTotals, t: UsageTotals): void {
  for (const k of Object.keys(into) as Array<keyof UsageTotals>) into[k] += t[k]
}

function emptyTotals(): UsageTotals {
  return toTotals(undefined)
}

function localMidnight(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function windowFor(rangeDays: number, now: number): { start: number; end: number; resolution: 'hour' | 'day' } {
  if (rangeDays === 1) {
    const end = Math.floor(now / HOUR_MS) * HOUR_MS + HOUR_MS
    return { start: end - 24 * HOUR_MS, end, resolution: 'hour' }
  }
  const today = localMidnight(now)
  const start = new Date(today)
  start.setDate(start.getDate() - (rangeDays - 1))
  const end = new Date(today)
  end.setDate(end.getDate() + 1)
  return { start: start.getTime(), end: end.getTime(), resolution: 'day' }
}

function buckets(win: { start: number; end: number; resolution: 'hour' | 'day' }): number[] {
  const out: number[] = []
  if (win.resolution === 'hour') {
    for (let t = win.start; t < win.end; t += HOUR_MS) out.push(t)
    return out
  }
  // Walk calendar days, not 24h steps, so DST days stay aligned to midnight.
  for (let d = new Date(win.start); d.getTime() < win.end; d.setDate(d.getDate() + 1)) out.push(d.getTime())
  return out
}

function labelFor(groupBy: UsageGroupBy, key: string, names: Map<string, string>): string {
  switch (groupBy) {
    case 'harness':
      return harnessRegistry.get(key)?.name ?? key
    case 'project':
      return key ? path.basename(key) : 'No project'
    case 'source':
      return key === 'agentkeeper' ? 'AgentKeeper' : 'Outside AgentKeeper'
    case 'role':
      return key || 'No role'
    case 'agency':
      return key ? names.get(key) ?? key : 'No agency'
    case 'model':
      return key.split(KEY_SEPARATOR)[1] ?? key
  }
}

export function getUsageSummary(request: UsageSummaryRequest): UsageSummary {
  const sqlite = getRawSqlite()
  const now = Date.now()
  const cutoff = usageCutoffMs(now)
  const win = windowFor(request.rangeDays, now)
  const from = Math.max(win.start, cutoff)
  const filter = request.projectPath === null ? '' : 'AND project_key = @project'
  const params = { from, to: win.end, project: request.projectPath }

  const totals = toTotals(sqlite.prepare(
    `SELECT ${SUM_COLUMNS} FROM usage_hourly WHERE hour >= @from AND hour < @to ${filter}`,
  ).get(params) as SumRow)

  const span = win.end - win.start
  const prevStart = win.start - span
  const previousTotals = prevStart >= cutoff
    ? toTotals(sqlite.prepare(
      `SELECT ${SUM_COLUMNS} FROM usage_hourly WHERE hour >= @from AND hour < @to ${filter}`,
    ).get({ ...params, from: prevStart, to: win.start }) as SumRow)
    : null

  const groupCol = GROUP_COLUMN[request.groupBy]
  const agencyNames = new Map<string, string>()
  if (request.groupBy === 'agency') {
    for (const r of sqlite.prepare('SELECT DISTINCT agency_id AS id, agency_name AS name FROM sessions WHERE agency_id IS NOT NULL').all() as Array<{ id: string; name: string | null }>) {
      if (r.name) agencyNames.set(r.id, r.name)
    }
  }

  const rows = sqlite.prepare(`
    SELECT hour, ${groupCol} AS g, ${SUM_COLUMNS}
    FROM usage_hourly WHERE hour >= @from AND hour < @to ${filter}
    GROUP BY hour, g
  `).all(params) as Array<SumRow & { hour: number; g: string }>

  const bucketStarts = buckets(win)
  const bucketIndex = (hour: number): number => {
    const key = win.resolution === 'hour' ? hour : localMidnight(hour)
    // Binary search keeps 365-day windows cheap.
    let lo = 0
    let hi = bucketStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (bucketStarts[mid]! <= key) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  const byGroup = new Map<string, { totals: UsageTotals; cost: number[]; tokens: number[] }>()
  for (const row of rows) {
    const t = toTotals(row)
    let entry = byGroup.get(row.g)
    if (!entry) {
      entry = { totals: emptyTotals(), cost: new Array(bucketStarts.length).fill(0), tokens: new Array(bucketStarts.length).fill(0) }
      byGroup.set(row.g, entry)
    }
    add(entry.totals, t)
    const i = bucketIndex(row.hour)
    entry.cost[i]! += t.costUsd
    entry.tokens[i]! += t.processedTokens
  }

  const ranked = [...byGroup.entries()].sort((a, b) =>
    b[1].totals.costUsd - a[1].totals.costUsd || b[1].totals.processedTokens - a[1].totals.processedTokens)

  let groups: UsageGroupRow[]
  if (request.groupBy === 'model') {
    const byHarness = new Map<string, UsageGroupRow>()
    for (const [key, entry] of ranked) {
      const [harnessId = '', model = key] = key.split(KEY_SEPARATOR)
      let parent = byHarness.get(harnessId)
      if (!parent) {
        parent = { key: harnessId, label: harnessRegistry.get(harnessId)?.name ?? harnessId, totals: emptyTotals(), children: [] }
        byHarness.set(harnessId, parent)
      }
      add(parent.totals, entry.totals)
      parent.children!.push({ key, label: model, harnessId, totals: entry.totals })
    }
    groups = [...byHarness.values()].sort((a, b) => b.totals.costUsd - a.totals.costUsd || b.totals.processedTokens - a.totals.processedTokens)
  } else {
    groups = ranked.map(([key, entry]) => ({ key, label: labelFor(request.groupBy, key, agencyNames), totals: entry.totals }))
  }

  // Chart keeps the top series and folds the tail into "Other" so colours stay distinguishable.
  const head = ranked.slice(0, SERIES_LIMIT)
  const tail = ranked.slice(SERIES_LIMIT)
  const series = head.map(([key, entry]) => ({ key, label: labelFor(request.groupBy, key, agencyNames), costUsd: entry.cost, tokens: entry.tokens }))
  if (tail.length) {
    const cost = new Array(bucketStarts.length).fill(0)
    const tokens = new Array(bucketStarts.length).fill(0)
    for (const [, entry] of tail) entry.cost.forEach((v, i) => { cost[i] += v; tokens[i] += entry.tokens[i]! })
    series.push({ key: '__other__', label: `Other (${tail.length})`, costUsd: cost, tokens })
  }

  const earliest = (sqlite.prepare('SELECT MIN(hour) AS h FROM usage_hourly').get() as { h: number | null }).h
  const firstTranscript = (sqlite.prepare("SELECT MIN(hour) AS h FROM usage_hourly WHERE origin = 'transcript'").get() as { h: number | null }).h
  const hasLedger = (sqlite.prepare("SELECT 1 FROM usage_hourly WHERE origin = 'ledger' LIMIT 1").get()) !== undefined

  return {
    window: win,
    totals,
    previousTotals,
    groups,
    series: { buckets: bucketStarts, groups: series },
    earliestHour: earliest,
    ledgerOnlyBefore: hasLedger ? firstTranscript : null,
    retentionDays: settingsStore.get().usageRetentionDays,
  }
}
