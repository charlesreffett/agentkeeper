import { describe, expect, it } from 'vitest'
import type { UsageGroupRow, UsageScanStatus, UsageSummary, UsageTotals } from '@shared/ipc-contract'
import { mergeScans, mergeUsageSummaries } from './mergeUsage'

const DAY = 86_400_000
const totals = (costUsd: number): UsageTotals => ({
  uncachedInput: costUsd, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0, processedTokens: costUsd * 10, requests: 1, costUsd, unpricedTokens: 0,
})
const row = (key: string, cost: number, children?: UsageGroupRow[]): UsageGroupRow => ({ key, label: key, totals: totals(cost), ...(children ? { children } : {}) })

function summary(groups: UsageGroupRow[], extra: Partial<UsageSummary> = {}, offset = 0): UsageSummary {
  return {
    window: { start: 0, end: 2 * DAY, resolution: 'day' },
    totals: totals(groups.reduce((sum, group) => sum + group.totals.costUsd, 0)),
    previousTotals: totals(1),
    groups,
    series: {
      buckets: [offset, DAY + offset],
      groups: groups.map(({ key, label, totals: { costUsd, processedTokens } }) => ({ key, label, costUsd: [0, costUsd], tokens: [0, processedTokens] })),
    },
    earliestHour: null, ledgerOnlyBefore: null, retentionDays: null, tasks: [],
    ...extra,
  }
}
const other = (count: number) => `${count} more`

describe('usage of several machines', () => {
  it('adds up the same model and keeps projects apart', () => {
    const models = mergeUsageSummaries([summary([row('h', 2, [row('m', 2)])]), summary([row('h', 3, [row('m', 1), row('n', 2)])])], other)!
    expect(models.totals).toEqual({ ...totals(5), requests: 2 })
    expect(models.groups).toHaveLength(1)
    expect(models.groups[0]!.children!.map(({ key, totals: { costUsd } }) => [key, costUsd])).toEqual([['m', 3], ['n', 2]])
    const projects = mergeUsageSummaries([summary([row('local~/w/app', 1)]), summary([row('rt-aaaaaaaa~/w/app', 4)])], other)!
    expect(projects.groups.map(({ key }) => key)).toEqual(['rt-aaaaaaaa~/w/app', 'local~/w/app'])
  })

  it('puts days of another time zone on the day they mostly cover', () => {
    const merged = mergeUsageSummaries([summary([row('m', 1)]), summary([row('m', 2)], {}, 3 * 3_600_000)], other)!
    expect(merged.series).toEqual({ buckets: [0, DAY], groups: [{ key: 'm', label: 'm', costUsd: [0, 3], tokens: [0, 30] }] })
  })

  it('folds the smallest lines without losing cost', () => {
    const many = (prefix: string, from: number) => Array.from({ length: 5 }, (_, i) => row(`${prefix}${i}`, from + i))
    const { groups } = mergeUsageSummaries([summary(many('a', 1)), summary(many('b', 10))], other)!.series
    expect(groups).toHaveLength(7)
    expect(groups.at(-1)).toMatchObject({ key: '__other__', label: '4 more' })
    expect(groups.reduce((sum, { costUsd }) => sum + costUsd[1]!, 0)).toBe(75)
  })

  it('claims no growth when one machine has no earlier period', () => {
    expect(mergeUsageSummaries([summary([]), summary([], { previousTotals: null })], other)!.previousTotals).toBeNull()
    expect(mergeUsageSummaries([], other)).toBeUndefined()
  })

  it('adds up one work item handled on two machines', () => {
    const task = { sourceId: 'jira', externalRef: 'A-1', title: null, costUsd: 1, processedTokens: 10, unpricedTokens: 0, sessions: 1 }
    expect(mergeUsageSummaries([summary([], { tasks: [task] }), summary([], { tasks: [{ ...task, title: 'Fix' }] })], other)!.tasks)
      .toEqual([{ ...task, title: 'Fix', costUsd: 2, processedTokens: 20, sessions: 2 }])
  })

  it('is as fresh as the machine scanned longest ago', () => {
    const scan = (extra: Partial<UsageScanStatus>): UsageScanStatus => ({ running: false, filesTotal: 9, filesDone: 9, lastScanAt: 10, lastError: null, ...extra })
    expect(mergeScans([scan({}), scan({ running: true, filesTotal: 4, filesDone: 1, lastScanAt: 5 })]))
      .toEqual({ running: true, filesTotal: 4, filesDone: 1, lastScanAt: 5, lastError: null })
    expect(mergeScans([scan({}), scan({ lastScanAt: null })])!.lastScanAt).toBeNull()
    expect(mergeScans([])).toBeNull()
  })
})
