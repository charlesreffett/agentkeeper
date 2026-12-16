import { describe, expect, it } from 'vitest'
import { matchRailShortcut, type KeyPress } from './rail-shortcuts'

const press = (key: string, code: string, held: Partial<KeyPress>): KeyPress => ({ key, code, meta: false, control: false, shift: false, alt: false, ...held })

describe('right panel shortcuts', () => {
  it('uses Command on macOS and Control elsewhere', () => {
    expect(matchRailShortcut(press('w', 'KeyW', { meta: true }), true)).toBe('close')
    expect(matchRailShortcut(press('w', 'KeyW', { control: true }), true)).toBeNull()
    expect(matchRailShortcut(press('w', 'KeyW', { control: true }), false)).toBe('close')
    expect(matchRailShortcut(press('w', 'KeyW', { meta: true, control: true }), true)).toBeNull()
  })

  it('reads the letter whatever its case, layout, or position', () => {
    for (const key of ['d', 'D', 'в', 'В']) expect(matchRailShortcut(press(key, 'KeyD', { meta: true, shift: true }), true), key).toBe('diff')
    // Dvorak: the letter wins over the position.
    expect(matchRailShortcut(press('e', 'KeyD', { meta: true, shift: true }), true)).toBe('files')
  })

  it('leaves other combinations alone', () => {
    expect(matchRailShortcut(press('b', 'KeyB', { meta: true }), true)).toBeNull()
    expect(matchRailShortcut(press('b', 'KeyB', { meta: true, shift: true, alt: true }), true)).toBeNull()
    expect(matchRailShortcut(press('w', 'KeyW', { meta: true, shift: true }), true)).toBeNull()
    expect(matchRailShortcut(press('Shift', 'ShiftLeft', { meta: true, shift: true }), true)).toBeNull()
  })
})
