import { describe, expect, it } from 'vitest'
import { shortcutKeys, spokenShortcut } from './shortcutKeys'

describe('shortcutKeys', () => {
  it('uses macOS glyphs on Mac', () => {
    expect(shortcutKeys('Mod+Enter', true)).toEqual(['⌘', '↵'])
    expect(shortcutKeys('Alt+Space', true)).toEqual(['⌥', 'Space'])
    expect(shortcutKeys('Control+Space', true)).toEqual(['⌃', 'Space'])
  })

  it('offers a spoken alternative to symbols', () => {
    expect(spokenShortcut('Mod+Shift+K', true)).toBe('Command + Shift + K')
    expect(spokenShortcut('Mod+Enter', false)).toBe('Ctrl + Enter')
    expect(spokenShortcut('', true)).toBe('')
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
