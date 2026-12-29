import { describe, expect, it } from 'vitest'
import {
  SHORTCUTS, shortcutIds, matchShortcut, validShortcut, shortcutConflict, normalizeShortcuts,
  shortcutCandidates, canRepeat, type KeyPress, type ShortcutContext,
} from './shortcuts'

const press = (key: string, code: string, held: Partial<KeyPress>): KeyPress => ({ key, code, meta: false, control: false, shift: false, alt: false, ...held })

describe('right panel shortcuts', () => {
  it('uses Command on macOS and Control elsewhere', () => {
    expect(matchShortcut(press('w', 'KeyW', { meta: true }), true)).toBe('close')
    expect(matchShortcut(press('w', 'KeyW', { control: true }), true)).toBeNull()
    expect(matchShortcut(press('w', 'KeyW', { control: true }), false)).toBe('close')
    expect(matchShortcut(press('w', 'KeyW', { meta: true, control: true }), true)).toBeNull()
  })

  it('reads the letter whatever its case, layout, or position', () => {
    for (const key of ['d', 'D', 'в', 'В']) expect(matchShortcut(press(key, 'KeyD', { meta: true, shift: true }), true), key).toBe('diff')
    // Dvorak: the letter wins over the position.
    expect(matchShortcut(press('e', 'KeyD', { meta: true, shift: true }), true)).toBe('files')
  })

  it('leaves other combinations alone', () => {
    expect(matchShortcut(press('b', 'KeyB', { meta: true }), true)).toBe('sidebar')
    expect(matchShortcut(press('b', 'KeyB', { meta: true, shift: true, alt: true }), true)).toBeNull()
    expect(matchShortcut(press('w', 'KeyW', { meta: true, shift: true }), true)).toBeNull()
    expect(matchShortcut(press('Shift', 'ShiftLeft', { meta: true, shift: true }), true)).toBeNull()
  })
})

const positions: Record<string, string> = {
  '[': 'BracketLeft', ']': 'BracketRight', ',': 'Comma', '/': 'Slash', '-': 'Minus',
  '=': 'Equal', '0': 'Digit0', '`': 'Backquote', Enter: 'Enter', Space: 'Space',
}
const layouts: Record<string, Record<string, string>> = {
  US: {},
  'Russian PC': { ...cyrillic('и'), Slash: '.', Backquote: 'ё', BracketRight: 'ъ' },
  'Russian Mac': { ...cyrillic('и'), Slash: '/', Backquote: ']', BracketRight: 'ъ' },
  Ukrainian: { ...cyrillic('і'), Slash: '.', Backquote: 'ґ', BracketRight: 'ї' },
  AZERTY: { KeyA: 'q', KeyQ: 'a', KeyW: 'z', KeyZ: 'w', Comma: 'm', KeyM: ',', Slash: '!', BracketLeft: '^', BracketRight: '$', Digit0: 'à', Minus: ')' },
  QWERTZ: { KeyY: 'z', KeyZ: 'y', Slash: '-', BracketLeft: 'ü', BracketRight: '+', Minus: 'ß', Equal: 'Dead' },
  Dvorak: { ...letters("axje.uidchtnmbrl'poygk,qf;"), Semicolon: 's', Period: 'v', Quote: '-', BracketLeft: '/', BracketRight: '=', Minus: '[', Equal: ']', Comma: 'w', Slash: 'z' },
}
function letters(keys: string) {
  return Object.fromEntries([...keys].map((key, i) => ['Key' + String.fromCharCode(65 + i), key]))
}
function cyrillic(b: string) {
  return { ...letters('ф' + b + 'свуапршолдьтщзйкыегмцчня'), Comma: 'б', BracketLeft: 'х' }
}

describe.each(Object.entries(layouts))('%s', (name, layout) => {
  it.each([true, false])('matches every default (mac=%s)', mac => {
    for (const id of shortcutIds) {
      const chord = SHORTCUTS[id]
      const key = chord.split('+').at(-1)!
      const shift = chord.includes('Shift+')
      let code = positions[key] ?? 'Key' + key
      let typed = layout[code] ?? key.toLowerCase()
      if (key === 'Enter' || key === 'Space') typed = key === 'Space' ? ' ' : 'Enter'
      if (name === 'Dvorak' || name === 'AZERTY' || name === 'QWERTZ') {
        const printed = Object.keys(layout).find(pos => layout[pos] === key.toLowerCase())
        if (printed) {
          code = printed
          typed = layout[printed]!
        }
        // German slash prints a minus and the right bracket prints a plus,
        // both zoom bindings. Also exercise events reporting the symbol.
        if (name === 'QWERTZ' && (key === '/' || key === ']')) typed = key
      }
      if (shift) typed = typed === '[' ? '{' : typed === ']' ? '}' : typed.toUpperCase()
      const input = press(typed, code, {
        meta: mac && chord.startsWith('Mod+'), control: (!mac && chord.startsWith('Mod+')) || chord.startsWith('Control+'),
        shift, alt: chord.startsWith('Alt+'),
      })
      const context: ShortcutContext = id === 'newTab' ? 'terminal' : ['address', 'reload', 'back', 'forward'].includes(id) ? 'browser' : 'app'
      expect(matchShortcut(input, mac, {}, context), id).toBe(id)
      expect(shortcutConflict(id, chord, {}, mac), id).toBeUndefined()
    }
  })
})

describe('editable shortcuts', () => {
  const ctrl = (key: string, code: string, shift = false) => press(key, code, { control: true, shift })
  it('prefers printed keys, including shifted punctuation, and warns about positional overlap', () => {
    const period = ctrl('.', 'Slash')
    expect(shortcutCandidates(period, false)).toEqual(['Mod+.', 'Mod+/'])
    expect(matchShortcut(period, false)).toBe('shortcuts')
    expect(matchShortcut(period, false, { sidebar: 'Mod+.' })).toBe('sidebar')
    expect(shortcutConflict('sidebar', 'Mod+.', {}, false, true)).toBe('shortcuts')
    expect(matchShortcut(ctrl('-', 'Slash'), false)).toBe('zoomOut')
    expect(matchShortcut(ctrl('+', 'BracketRight'), false, {}, 'browser')).toBe('zoomIn')
    expect(matchShortcut(ctrl('-', 'Slash'), false, { zoomOut: null })).toBe('shortcuts')
    expect(matchShortcut(ctrl('=', 'Slash'), false)).toBe('zoomIn')
    expect(matchShortcut(ctrl('!', 'Slash'), false)).toBe('shortcuts')
    expect(matchShortcut(ctrl('ü', 'BracketLeft'), false, {}, 'browser')).toBe('back')
    expect(matchShortcut(ctrl('}', 'Equal', true), false)).toBe('nextSession')
    expect(matchShortcut(ctrl('z', 'KeyY'), false, { search: 'Mod+Y' })).toBeNull()
  })
  it('requires exact modifiers and ignores composition and repeated toggles', () => {
    for (const key of ['k', 'b', 'f']) expect(matchShortcut(ctrl(key, 'Key' + key.toUpperCase()), true)).toBeNull()
    expect(matchShortcut(ctrl('K', 'KeyK', true), false)).toBeNull()
    expect(matchShortcut(ctrl('F', 'KeyF', true), false)).toBe('focus')
    expect(matchShortcut({ ...ctrl('f', 'KeyF'), isComposing: true }, false)).toBeNull()
    expect(shortcutIds.filter(canRepeat)).toEqual(['zoomIn', 'zoomOut'])
    expect(matchShortcut(ctrl('+', 'Equal', true), false)).toBe('zoomIn')
    expect(matchShortcut(ctrl('+', 'Equal', true), false, { zoomIn: null })).toBeNull()
  })
  it('reserves terminal input and distinguishes overlapping scopes', () => {
    for (const key of ['w', 'k', 'i', 'b', 'f', '/', '=', '0']) expect(matchShortcut(ctrl(key, ''), false, {}, 'terminal')).toBeNull()
    expect(matchShortcut(ctrl('t', 'KeyT'), false, {}, 'terminal')).toBe('newTab')
    expect(matchShortcut(ctrl('t', 'KeyT'), false)).toBeNull()
    expect(validShortcut('newTab', 'Mod+B', false)).toBe(false)
    expect(validShortcut('newTab', 'Mod+Shift+P', false)).toBe(true)
    expect(matchShortcut(ctrl('B', 'KeyB', true), false, {}, 'terminal')).toBe('toggle')
    expect(matchShortcut(press('w', 'KeyW', { meta: true }), true, {}, 'terminal')).toBeNull()
    expect(matchShortcut(press('k', 'KeyK', { meta: true }), true, {}, 'terminal')).toBe('search')
    for (const mac of [true, false]) {
      expect(matchShortcut(ctrl('`', 'Backquote'), mac, {}, 'terminal')).toBe('terminal')
      expect(shortcutConflict('delivery', 'Mod+T', {}, mac)).toBeUndefined()
      expect(shortcutConflict('composer', 'Mod+L', {}, mac)).toBeUndefined()
      expect(shortcutConflict('shortcuts', 'Mod+L', {}, mac)).toBe('composer')
    }
    expect(shortcutConflict('search', 'Mod+T', {}, true)).toBe('newTab')
    expect(shortcutConflict('search', 'Mod+T', {}, false)).toBeUndefined()
  })
  it('keeps only valid overrides including swaps and explicit clears', () => {
    for (const value of ['K', 'Shift+K', 'Mod+Z', 'Mod+R', 'Mod+Shift+I', 'Mod+Q', 'Mod+Tab', 'Mod+ArrowLeft', 'Mod+Escape', 'Mod+Ctrl+K']) {
      expect(validShortcut('search', value, true), value).toBe(false)
    }
    expect(normalizeShortcuts({ search: 'Mod+B', sidebar: 'Mod+K', find: null, terminal: 'Mod+`', bad: 'Mod+P', details: 1 }, false))
      .toEqual({ search: 'Mod+B', sidebar: 'Mod+K', find: null })
    expect(normalizeShortcuts({ search: 'Mod+B', settings: 'Mod+K' }, true)).toEqual({})
    expect(normalizeShortcuts({ search: 'Mod+K', find: false, delivery: 'Enter' }, true)).toEqual({})
    expect(normalizeShortcuts(null, true)).toEqual({})
  })
})
