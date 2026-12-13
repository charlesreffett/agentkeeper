import { describe, expect, it } from 'vitest'
import { shortcutKeys } from './shortcutKeys'

describe('shortcutKeys', () => {
  it('uses macOS glyphs on Mac', () => {
    expect(shortcutKeys('Mod+Enter', true)).toEqual(['⌘', '↵'])
    expect(shortcutKeys('Alt+Space', true)).toEqual(['⌥', 'Space'])
    expect(shortcutKeys('Control+Space', true)).toEqual(['⌃', 'Space'])
  })

  it('uses words elsewhere', () => {
    expect(shortcutKeys('Mod+Enter', false)).toEqual(['Ctrl', 'Enter'])
    expect(shortcutKeys('Alt+Space', false)).toEqual(['Alt', 'Space'])
  })

  it('passes unknown keys through', () => {
    expect(shortcutKeys('/', true)).toEqual(['/'])
    expect(shortcutKeys('Shift+K', false)).toEqual(['Shift', 'K'])
  })
})
