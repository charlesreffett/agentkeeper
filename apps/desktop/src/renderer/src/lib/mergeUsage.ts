import type { UsageGroupRow, UsageModelDetail, UsageScanStatus, UsageSummary, UsageTaskRow, UsageTotals } from '@shared/ipc-contract'

// Matches what one runtime plots, so a second machine does not add colors.
const SERIES_LIMIT = 6
const OTHER = '__other__'
const SESSION_LIMIT = 50
const TOP_PROJECTS = 5

function zero(): UsageTotals {
  return { uncachedInput: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0, processedTokens: 0, requests: 0, costUsd: 0, unpricedTokens: 0 }
}

function sum(all: UsageTotals[]): UsageTotals {
  const out = zero()
  for (const one of all) for (const key of Object.keys(out) as Array<keyof UsageTotals>) out[key] += one[key]
  return out
}

const byCost = (a: { totals: UsageTotals }, b: { totals: UsageTotals }) =>
  b.totals.costUsd - a.totals.costUsd || b.totals.processedTokens - a.totals.processedTokens

const earliest = (values: Array<number | null>) => {
  const known = values.filter((value): value is number => value !== null)
  return known.length ? Math.min(...known) : null
}
const latest = (values: Array<number | null>) => {
  const known = values.filter((value): value is number => value !== null)
  return known.length ? Math.max(...known) : null
}

function mergeGroups(rows: UsageGroupRow[]): UsageGroupRow[] {
  const byKey = new Map<string, UsageGroupRow[]>()
  for (const row of rows) byKey.set(row.key, [...(byKey.get(row.key) ?? []), row])
  return [...byKey.values()].map((same) => {
    const children = same.flatMap((row) => row.children ?? [])
    return { ...same[0]!, totals: sum(same.map((row) => row.totals)), ...(children.length ? { children: mergeGroups(children) } : {}) }
  }).sort(byCost)
}

/** The bucket of `target` that holds `start`. Machines in other time zones start their days at other hours. */
function bucketFor(target: number[], start: number, width: number): number {
  const middle = start + width / 2
  let index = 0
  while (index + 1 < target.length && target[index + 1]! <= middle) index++
  return index
}

function mergeSeries(summaries: UsageSummary[], otherLabel: (count: number) => string): UsageSummary['series'] {
  const { buckets } = summaries[0]!.series
  const width = summaries[0]!.window.resolution === 'hour' ? 3_600_000 : 86_400_000
  type Line = UsageSummary['series']['groups'][number]
  const lines = new Map<string, Line>()
  const empty = (key: string, label: string): Line =>
    ({ key, label, costUsd: buckets.map(() => 0), tokens: buckets.map(() => 0) })
  const addTo = (line: Line, index: number, costUsd: number, tokens: number) => {
    line.costUsd[index]! += costUsd
    line.tokens[index]! += tokens
  }
  for (const { series } of summaries) {
    const targets = series.buckets.map((start) => bucketFor(buckets, start, width))
    for (const group of series.groups) {
      const line = lines.get(group.key) ?? empty(group.key, group.label)
      lines.set(group.key, line)
      targets.forEach((target, i) => addTo(line, target, group.costUsd[i] ?? 0, group.tokens[i] ?? 0))
    }
  }
  const total = (values: number[]) => values.reduce((a, b) => a + b, 0)
  const ranked = [...lines.values()].filter((line) => line.key !== OTHER)
    .sort((a, b) => total(b.costUsd) - total(a.costUsd) || total(b.tokens) - total(a.tokens))
  const plotted = ranked.slice(0, SERIES_LIMIT)
  const folded = [...ranked.slice(SERIES_LIMIT), ...[lines.get(OTHER)].filter((line) => line !== undefined)]
  if (folded.length) {
    const groups = new Set(summaries.flatMap((summary) => summary.groups.flatMap((group) => group.children ?? [group]).map((group) => group.key)))
    const other = empty(OTHER, otherLabel(Math.max(1, groups.size - plotted.length)))
    for (const line of folded) buckets.forEach((_, i) => addTo(other, i, line.costUsd[i]!, line.tokens[i]!))
    plotted.push(other)
  }
  return { buckets, groups: plotted }
}

function mergeTasks(rows: UsageTaskRow[]): UsageTaskRow[] {
  const byItem = new Map<string, UsageTaskRow>()
  for (const row of rows) {
    const key = JSON.stringify([row.sourceId, row.externalRef])
    const known = byItem.get(key)
    byItem.set(key, known
      ? {
          ...known,
          title: known.title ?? row.title,
          costUsd: known.costUsd + row.costUsd,
          processedTokens: known.processedTokens + row.processedTokens,
          unpricedTokens: known.unpricedTokens + row.unpricedTokens,
          sessions: known.sessions + row.sessions,
        }
      : row)
  }
  return [...byItem.values()].sort((a, b) => b.costUsd - a.costUsd || b.processedTokens - a.processedTokens)
}

/** One summary over every machine. Rows with the same key add up; project keys are refs, so projects stay apart. */
export function mergeUsageSummaries(summaries: UsageSummary[], otherLabel: (count: number) => string): UsageSummary | undefined {
  if (summaries.length < 2) return summaries[0]
  const previous = summaries.map((summary) => summary.previousTotals)
  return {
    window: summaries[0]!.window,
    totals: sum(summaries.map((summary) => summary.totals)),
    // A sum without one machine's prior period would show growth that did not happen.
    previousTotals: previous.every((totals) => totals !== null) ? sum(previous) : null,
    groups: mergeGroups(summaries.flatMap((summary) => summary.groups)),
    series: mergeSeries(summaries, otherLabel),
    // A machine without any usage has no gap to warn about.
    earliestHour: latest(summaries.map((summary) => summary.earliestHour)),
    ledgerOnlyBefore: latest(summaries.map((summary) => summary.ledgerOnlyBefore)),
    retentionDays: earliest(summaries.map((summary) => summary.retentionDays)),
    tasks: mergeTasks(summaries.flatMap((summary) => summary.tasks)),
  }
}

export function mergeModelDetails(details: UsageModelDetail[]): UsageModelDetail | undefined {
  if (details.length < 2) return details[0]
  const used = details.filter((detail) => detail.totals.processedTokens > 0)
  const costs = used.map((detail) => detail.costByType)
  const sessions = details.flatMap((detail) => detail.sessions).sort(byCost)
  return {
    totals: sum(details.map((detail) => detail.totals)),
    costByType: costs.length && costs.every((cost) => cost !== null)
      ? costs.reduce((a, b) => ({ input: a.input + b.input, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, output: a.output + b.output }))
      : null,
    topProjects: details.flatMap((detail) => detail.topProjects).sort(byCost).slice(0, TOP_PROJECTS),
    sessions: sessions.slice(0, SESSION_LIMIT),
    moreSessions: details.reduce((count, detail) => count + detail.moreSessions, 0) + Math.max(0, sessions.length - SESSION_LIMIT),
  }
}

export function mergeScans(statuses: UsageScanStatus[]): UsageScanStatus | null {
  if (!statuses.length) return null
  return {
    running: statuses.some((status) => status.running),
    filesTotal: statuses.reduce((total, status) => total + (status.running ? status.filesTotal : 0), 0),
    filesDone: statuses.reduce((total, status) => total + (status.running ? status.filesDone : 0), 0),
    // "Updated" must hold for every machine, so the oldest scan counts.
    lastScanAt: statuses.some((status) => status.lastScanAt === null) ? null : earliest(statuses.map((status) => status.lastScanAt)),
    lastError: statuses.find((status) => status.lastError)?.lastError ?? null,
  }
}
