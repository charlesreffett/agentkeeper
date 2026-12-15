import { expect, it } from 'vitest'
import { findTurnSnapshot, type TurnSnapshot } from './diffs'

const turn = (agentLocalId: string, n: number, startedAt: number, endedAt: number | null): TurnSnapshot => ({
  agentLocalId, turn: n, startedAt, endedAt, worktreePath: '/repo', startRef: null, endRef: null, otherWritersDetected: false, skipReason: null,
})
it('pairs transcript turns with snapshots by overlap', () => {
  const turns = [turn('a', 3, 20_000, null), turn('b', 1, 5_000, 9_000), turn('a', 2, 12_000, 12_100), turn('a', 1, 1_000, 10_000)]
  expect(findTurnSnapshot(turns, 'a', 5_000, 9_500)?.turn).toBe(1)
  expect(findTurnSnapshot(turns, 'a', 24_000, null)?.turn).toBe(3)
  expect(findTurnSnapshot(turns, 'a', 14_000, 15_000)).toBeUndefined()
  expect(findTurnSnapshot(turns, 'a', null, null)).toBeUndefined()
})
