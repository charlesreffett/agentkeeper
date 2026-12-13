import path from 'node:path'
import { getRawSqlite } from '../db/index'
import { harnessRegistry } from '../harness'
import { settingsStore } from '../settings'
import type { UsageGroupBy, UsageGroupRow, UsageModelDetail, UsageModelDetailRequest, UsageSessionRow, UsageSummary, UsageSummaryRequest, UsageTotals } from '../../shared/ipc-contract'
import { lookupUsagePricing } from '../pricing'
import { usageCutoffMs } from './scanner'
import { t } from '../translate'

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
      return key ? path.basename(key) : t('usage.usage.groups.noProject')
    case 'source':
      return key === 'agentkeeper' ? 'AgentKeeper' : t('usage.usage.groups.outside')
    case 'role':
      return key || t('usage.usage.groups.noRole')
    case 'agency':
      return key ? names.get(key) ?? key : t('usage.usage.groups.noAgency')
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
    series.push({ key: '__other__', label: t('usage.usage.groups.other', { count: tail.length }), costUsd: cost, tokens })
  }

  const earliest = (sqlite.prepare('SELECT MIN(hour) AS h FROM usage_hourly').get() as { h: number | null }).h
  const firstTranscript = (sqlite.prepare("SELECT MIN(hour) AS h FROM usage_hourly WHERE origin = 'transcript'").get() as { h: number | null }).h
  const hasLedger = (sqlite.prepare("SELECT 1 FROM usage_hourly WHERE origin = 'ledger' LIMIT 1").get()) !== undefined

  // Whole-session totals for sessions active in the window, grouped by the
  // work item their AgentKeeper session is linked to.
  const tasks = sqlite.prepare(`
    SELECT s.work_item_source_id AS sourceId, s.work_item_external_ref AS externalRef,
           MAX(s.work_item_title) AS title,
           SUM(CASE WHEN us.reported_cost_usd > 0 THEN us.reported_cost_usd ELSE us.computed_cost_usd END) AS costUsd,
           SUM(us.uncached_input + us.cache_read + us.cache_write_5m + us.cache_write_1h + us.output) AS processedTokens,
           SUM(us.unpriced_tokens) AS unpricedTokens,
           COUNT(DISTINCT s.local_id) AS sessions
    FROM usage_sessions us
    JOIN (SELECT DISTINCT sdk_session_id, session_local_id FROM agents WHERE sdk_session_id IS NOT NULL) a
      ON a.sdk_session_id = us.session_id
    JOIN sessions s ON s.local_id = a.session_local_id
    WHERE s.work_item_external_ref IS NOT NULL AND us.last_ts >= @from AND us.first_ts < @to
      ${request.projectPath === null ? '' : 'AND us.project_key = @project'}
    GROUP BY s.work_item_source_id, s.work_item_external_ref
    ORDER BY costUsd DESC, processedTokens DESC
    LIMIT 25
  `).all(params) as UsageSummary['tasks']

  return {
    tasks,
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

const SESSION_LIMIT = 50

export function getUsageModelDetail(request: UsageModelDetailRequest): UsageModelDetail {
  const sqlite = getRawSqlite()
  const now = Date.now()
  const win = windowFor(request.rangeDays, now)
  const from = Math.max(win.start, usageCutoffMs(now))
  const filter = request.projectPath === null ? '' : 'AND project_key = @project'
  const params = { from, to: win.end, project: request.projectPath, harness: request.harnessId, model: request.model }
  const where = `hour >= @from AND hour < @to AND harness_id = @harness AND model = @model ${filter}`

  const totals = toTotals(sqlite.prepare(`SELECT ${SUM_COLUMNS} FROM usage_hourly WHERE ${where}`).get(params) as SumRow)

  const pricing = lookupUsagePricing(request.model)
  const split = sqlite.prepare(`
    SELECT SUM(uncached_input) AS input, SUM(cache_read) AS cacheRead, SUM(cache_write_5m) AS w5, SUM(cache_write_1h) AS w1, SUM(output) AS output
    FROM usage_hourly WHERE ${where}
  `).get(params) as { input: number | null; cacheRead: number | null; w5: number | null; w1: number | null; output: number | null }
  const M = 1_000_000
  const costByType = pricing
    ? {
        input: ((split.input ?? 0) * pricing.input) / M,
        cacheRead: ((split.cacheRead ?? 0) * pricing.cacheRead) / M,
        cacheWrite: ((split.w5 ?? 0) * pricing.cacheWrite5m + (split.w1 ?? 0) * pricing.cacheWrite1h) / M,
        output: ((split.output ?? 0) * pricing.output) / M,
      }
    : null

  const projectRows = sqlite.prepare(`
    SELECT project_key AS g, ${SUM_COLUMNS} FROM usage_hourly WHERE ${where}
    GROUP BY project_key ORDER BY costUsd DESC, uncachedInput + cacheRead + output DESC LIMIT 5
  `).all(params) as Array<SumRow & { g: string }>
  const topProjects = projectRows.map((r) => ({ key: r.g, label: labelFor('project', r.g, new Map()), totals: toTotals(r) }))

  // Session rows carry whole-session totals; the window only selects which sessions appear.
  const sessionFilter = request.projectPath === null ? '' : 'AND us.project_key = @project'
  const sessionWhere = `us.harness_id = @harness AND us.model = @model AND us.last_ts >= @from AND us.first_ts < @to ${sessionFilter}`
  const sessionCount = (sqlite.prepare(`SELECT COUNT(*) AS n FROM usage_sessions us WHERE ${sessionWhere}`).get(params) as { n: number }).n
  const sessionRows = sqlite.prepare(`
    SELECT us.harness_id AS harnessId, us.session_id AS sessionId, us.source, us.project_key AS projectKey, us.cwd,
           us.first_ts AS firstTs, us.last_ts AS lastTs,
           us.uncached_input AS uncachedInput, us.cache_read AS cacheRead, us.cache_write_5m + us.cache_write_1h AS cacheWrite,
           us.output, us.reasoning, us.requests,
           CASE WHEN us.reported_cost_usd > 0 THEN us.reported_cost_usd ELSE us.computed_cost_usd END AS costUsd,
           us.unpriced_tokens AS unpricedTokens,
           (SELECT a.session_local_id FROM agents a WHERE a.sdk_session_id = us.session_id LIMIT 1) AS localSessionId
    FROM usage_sessions us WHERE ${sessionWhere}
    ORDER BY costUsd DESC, us.last_ts DESC LIMIT ${SESSION_LIMIT}
  `).all(params) as Array<SumRow & Omit<UsageSessionRow, 'totals' | 'title'>>
  const titleOf = sqlite.prepare('SELECT title, initial_prompt AS prompt FROM sessions WHERE local_id = ?')
  const sessions: UsageSessionRow[] = sessionRows.map((r) => {
    const meta = r.localSessionId ? titleOf.get(r.localSessionId) as { title: string | null; prompt: string } | undefined : undefined
    return {
      harnessId: r.harnessId,
      sessionId: r.sessionId,
      source: r.source,
      projectKey: r.projectKey,
      cwd: r.cwd,
      firstTs: r.firstTs,
      lastTs: r.lastTs,
      totals: toTotals(r),
      localSessionId: r.localSessionId,
      title: meta?.title || meta?.prompt?.slice(0, 80) || null,
    }
  })

  return { totals, costByType, topProjects, sessions, moreSessions: Math.max(0, sessionCount - sessions.length) }
}
