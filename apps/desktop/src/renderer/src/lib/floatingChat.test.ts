import { describe, expect, it } from 'vitest'
import { heightShare, isDrag, parsePlacement, snapChat } from './floatingChat'

const space = { width: 1200, height: 800 }
const from = { x: 900, y: 400 }
const drop = (start: Parameters<typeof snapChat>[0]['start'], dx: number, dy: number, height = 500, width = 384) =>
  Object.values(snapChat({ start, from, to: { x: from.x + dx, y: from.y + dy }, size: { width, height }, space })).join(' ')

describe('dropping the floating chat', () => {
  it.each([
    ['right', 'bottom', -97, 0, 500, 'left bottom'],
    ['right', 'bottom', -96, 0, 500, 'right bottom'],
    ['right', 'bottom', 300, 300, 500, 'right bottom'],
    ['right', 'bottom', 0, -97, 500, 'right top'],
    ['right', 'bottom', -400, -200, 500, 'left top'],
    ['left', 'top', 97, 0, 500, 'right top'],
    ['left', 'top', -300, 97, 500, 'left bottom'],
    // Collapsed to its bar.
    ['right', 'bottom', 0, -97, 40, 'right top'],
    // Little room above: half of the 36px is enough.
    ['right', 'bottom', 0, -19, 740, 'right top'],
    ['right', 'bottom', 0, -18, 740, 'right bottom'],
    // Full height: only the sides.
    ['right', 'bottom', -200, -600, 776, 'left bottom'],
  ] as const)('%s %s by %i, %i at height %i rests at %s', (side, edge, dx, dy, height, result) => {
    expect(drop({ side, edge }, dx, dy, height)).toBe(result)
  })

  it('has no other side when it fills the width', () => {
    expect(drop({ side: 'right', edge: 'bottom' }, -500, 0, 500, 1176)).toBe('right bottom')
  })
})

describe('floating chat', () => {
  it('tells a click from a drag', () => {
    expect(isDrag(from, { x: 903, y: 402 })).toBe(false)
    expect(isDrag(from, { x: 903, y: 404 })).toBe(true)
  })

  it('keeps the height between the minimum and the space', () => {
    expect(heightShare(10, 824)).toBe(0.4)
    expect(heightShare(400, 824)).toBe(0.5)
    expect(heightShare(5000, 824)).toBe(1)
    // A space shorter than the minimum.
    expect(heightShare(10, 224)).toBe(1)
    expect(heightShare(10, 0)).toBe(1)
  })

  it('replaces what it cannot read with defaults', () => {
    const fallback = { side: 'right', edge: 'bottom', height: 0.65 }
    for (const json of [null, '', '{', 'null', '3', '{"side": 1, "edge": "x", "height": "1"}']) expect(parsePlacement(json), String(json)).toEqual(fallback)
    expect(parsePlacement('{"side":"left","edge":"top","height":7}')).toEqual({ side: 'left', edge: 'top', height: 1 })
  })
})
