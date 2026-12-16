import { describe, expect, it } from 'vitest'
import { MAX_RAILS, RAIL_WIDTH, clampRailWidth, defaultRail, parseRails, serializeRails, type SessionRail } from './sessionRail'

describe('session rails', () => {
  it('survives a round trip', () => {
    const rails = new Map<string, SessionRail>([
      ['a', { open: true, tab: 'diff', diffSource: { kind: 'turn', agent: 'x', turn: 3 } }],
      ['b', { open: false, tab: 'browser', diffSource: { kind: 'commit', sha: 'abc' } }],
    ])
    expect(parseRails(serializeRails(rails))).toEqual(rails)
  })

  it('replaces what it cannot read with defaults', () => {
    for (const json of [null, '', '{', '{}', 'null', '[1, null, ["x"]]']) expect([...parseRails(json).values()].every((rail) => !rail.open), String(json)).toBe(true)
    expect(parseRails('[["a", {"open": "yes", "tab": "gone", "diffSource": {"kind": "turn"}}]]').get('a')).toEqual(defaultRail())
  })

  it('drops the least recently used beyond the limit', () => {
    const rails = new Map(Array.from({ length: MAX_RAILS + 5 }, (_, i) => [`s${i}`, defaultRail()] as const))
    const kept = [...parseRails(serializeRails(rails)).keys()]
    expect(kept).toHaveLength(MAX_RAILS)
    expect(kept[0]).toBe('s5')
  })

  it('keeps the width in range', () => {
    expect(clampRailWidth(NaN)).toBe(RAIL_WIDTH.default)
    expect(clampRailWidth(0)).toBe(RAIL_WIDTH.min)
    expect(clampRailWidth(5)).toBe(RAIL_WIDTH.max)
    expect(clampRailWidth(0.5)).toBe(0.5)
  })
})
