export const SHORTCUTS = {
  search: 'Mod+K', // i18n-ignore: key names
  settings: 'Mod+,', // i18n-ignore: key names
  shortcuts: 'Mod+/', // i18n-ignore: key names
  newSession: 'Mod+N', // i18n-ignore: key names
  nextSession: 'Mod+Shift+]', // i18n-ignore: key names
  previousSession: 'Mod+Shift+[', // i18n-ignore: key names
  attention: 'Mod+Shift+A', // i18n-ignore: key names
  stop: 'Mod+Shift+S', // i18n-ignore: key names
  details: 'Mod+I', // i18n-ignore: key names
  composer: 'Mod+L', // i18n-ignore: key names
  delivery: 'Mod+Enter', // i18n-ignore: key names
  pushToTalk: 'Alt+Space', // i18n-ignore: key names
  sidebar: 'Mod+B', // i18n-ignore: key names
  toggle: 'Mod+Shift+B', // i18n-ignore: key names
  files: 'Mod+Shift+E', // i18n-ignore: key names
  diff: 'Mod+Shift+D', // i18n-ignore: key names
  focus: 'Mod+Shift+F', // i18n-ignore: key names
  close: 'Mod+W', // i18n-ignore: key names
  terminal: 'Control+`', // i18n-ignore: key names
  newTab: 'Mod+T', // i18n-ignore: key names
  find: 'Mod+F', // i18n-ignore: key names
  zoomIn: 'Mod+=', // i18n-ignore: key names
  zoomOut: 'Mod+-', // i18n-ignore: key names
  actualSize: 'Mod+0', // i18n-ignore: key names
  address: 'Mod+L', // i18n-ignore: key names
  reload: 'Mod+R', // i18n-ignore: key names
  back: 'Mod+[', // i18n-ignore: key names
  forward: 'Mod+]', // i18n-ignore: key names
} as const

export type ShortcutId = keyof typeof SHORTCUTS
export type ShortcutOverrides = Partial<Record<ShortcutId, string | null>>
export type ShortcutContext = 'app' | 'terminal' | 'browser'
export const shortcutIds = Object.keys(SHORTCUTS) as ShortcutId[]

export interface KeyPress {
  key: string
  code: string
  meta: boolean
  control: boolean
  shift: boolean
  alt: boolean
  isComposing?: boolean
}

const positions: Record<string, string> = {
  Slash: '/', Period: '.', Comma: ',', BracketLeft: '[', BracketRight: ']',
  Backquote: '`', Minus: '-', Equal: '=', Semicolon: ';', Quote: "'", Backslash: '\\',
  Space: 'Space', Enter: 'Enter', NumpadEnter: 'Enter', // i18n-ignore: key names
}
const shifted: Record<string, string> = {
  '{': '[', '}': ']', '?': '/', '<': ',', '>': '.', '~': '`',
  '_': '-', '+': '=', ':': ';', '"': "'", '|': '\\',
}
const validKey = (key: string) => /^[A-Z0-9]$/.test(key) || Object.values(positions).includes(key)

// The recorder uses the first candidate. Dispatch can also use the physical
// position when a layout puts punctuation on another key (Russian PC, etc.).
export function shortcutCandidates(input: KeyPress, mac: boolean): string[] {
  if (input.isComposing || input.meta && (!mac || input.control)) return []
  const mod = mac ? input.meta : input.control
  if (!mod && !input.control && !input.alt) return []
  const prefix = (mod ? 'Mod+' : input.control ? 'Control+' : '') + // i18n-ignore: key names
    (input.alt ? 'Alt+' : '') + (input.shift ? 'Shift+' : '') // i18n-ignore: key names
  const { key, code } = input
  if (/^[a-z]$/i.test(key)) return [prefix + key.toUpperCase()]
  const position = positions[code] ?? /^(?:Key|Digit)([A-Z0-9])$/.exec(code)?.[1]
  const typed = key === ' ' ? 'Space' : shifted[key] ?? key // i18n-ignore: key names
  const keys = validKey(typed) ? [prefix + typed] : []
  if (position && position !== typed) keys.push(prefix + position)
  return keys
}

export function binding(id: ShortcutId, changes: ShortcutOverrides = {}): string {
  return changes[id] === null ? '' : changes[id] ?? SHORTCUTS[id]
}

const browserOnly: ShortcutId[] = ['address', 'reload', 'back', 'forward']
const appOnly: ShortcutId[] = ['search', 'sidebar', 'details', 'composer', 'delivery', 'pushToTalk']

function applies(id: ShortcutId, context: ShortcutContext, key: string, mac: boolean): boolean {
  if (context === 'terminal' && !mac && /^Mod\+.$/.test(key)) {
    return (id === 'newTab' && key === SHORTCUTS.newTab) || key === 'Mod+`'
  }
  if (id === 'newTab') return context === 'terminal'
  if (browserOnly.includes(id)) return context === 'browser'
  if (context === 'browser') return !appOnly.includes(id)
  if (context !== 'terminal') return true
  if (id === 'close' || id === 'delivery' || id === 'pushToTalk') return false
  return true
}

export function canRepeat(id: ShortcutId): boolean {
  return id === 'zoomIn' || id === 'zoomOut'
}

function canonical(key: string, mac: boolean): string {
  return mac ? key : key.replace(/^Control\+/, 'Mod+')
}

function chords(id: ShortcutId, key: string, mac: boolean): string[] {
  // Keep the old menu's hidden Plus accelerator only with the default binding.
  return id === 'zoomIn' && key === SHORTCUTS.zoomIn ? [key, 'Mod+Shift+='] : [canonical(key, mac)]
}

export function matchShortcut(input: KeyPress, mac: boolean, changes: ShortcutOverrides = {}, context: ShortcutContext = 'app'): ShortcutId | null {
  for (const candidate of shortcutCandidates(input, mac)) {
    for (const id of shortcutIds) {
      if (applies(id, context, candidate, mac) && chords(id, binding(id, changes), mac).includes(candidate)) return id
    }
  }
  return null
}

const fixed = new Set([
  'Mod+A', 'Mod+C', 'Mod+V', 'Mod+X', 'Mod+Z', 'Mod+Y', 'Mod+Shift+Z', // i18n-ignore: key names
  'Mod+Shift+V', 'Mod+Alt+Shift+V', 'Mod+Q', 'Mod+M', 'Mod+H', 'Mod+Alt+H', // i18n-ignore: key names
  'Mod+`', 'Mod+Shift+`', 'Mod+R', 'Mod+Shift+R', 'Mod+Alt+I', 'Mod+Shift+I', // i18n-ignore: key names
])

export function validShortcut(id: ShortcutId, value: string, mac: boolean): boolean {
  const key = canonical(value, mac)
  if (key === canonical(SHORTCUTS[id], mac)) return true
  if (fixed.has(key) || (id === 'newTab' && !applies(id, 'terminal', key, mac))) return false
  const match = /^(?:(?:Mod|Control)\+(?:Alt\+)?|Alt\+)(?:Shift\+)?([^+]+)$/.exec(value)
  return !!match && validKey(match[1]!)
}

const contexts: ShortcutContext[] = ['app', 'terminal', 'browser']
export function shortcutConflict(id: ShortcutId, key: string, changes: ShortcutOverrides, mac: boolean, ambiguity = false): ShortcutId | undefined {
  if (!key) return
  return shortcutIds.find(other => other !== id && chords(id, key, mac).some(a =>
    chords(other, binding(other, changes), mac).some(b =>
      (ambiguity ? ambiguous(a, b) : a === b) &&
      contexts.some(context => applies(id, context, a, mac) && applies(other, context, b, mac)))))
}

// Printed vs positional punctuation on Russian/Ukrainian PC, German,
// French and Dvorak layouts. The printed character always wins.
function ambiguous(a: string, b: string): boolean {
  if (a.slice(0, -1) !== b.slice(0, -1)) return false
  const pair = a.slice(-1) + b.slice(-1)
  return ['./', '-/', '=/', '=-', '/[', '=]', ']-', '[=', ',;', '.:', '`]'].some(keys => pair === keys || pair === keys[1]! + keys[0]!)
}

export function normalizeShortcuts(raw: unknown, mac: boolean): ShortcutOverrides {
  const changes: ShortcutOverrides = {}
  if (!raw || typeof raw !== 'object') return changes
  for (const id of shortcutIds) {
    const key = (raw as ShortcutOverrides)[id]
    if (key === null) changes[id] = null
    else if (typeof key === 'string' && validShortcut(id, key, mac) && canonical(key, mac) !== canonical(SHORTCUTS[id], mac)) changes[id] = key
  }
  // Allow swaps, but never let invalid overrides shadow a restored default.
  let removed: boolean
  do {
    removed = false
    for (const id of shortcutIds) {
      const key = changes[id]
      if (key && shortcutConflict(id, key, changes, mac)) {
        delete changes[id]
        removed = true
      }
    }
  } while (removed)
  return changes
}
