/**
 * Turn a shortcut like `Mod+Enter` or `Alt+Space` into the individual key
 * caps a tooltip renders. `Mod` is Command on macOS and Control elsewhere.
 */
export function shortcutKeys(shortcut: string, mac: boolean): string[] {
  return shortcut
    .split('+')
    .map((key) => key.trim())
    .filter(Boolean)
    .map((key) => (mac ? MAC_KEYS : OTHER_KEYS)[key.toLowerCase()] ?? key)
}

const MAC_KEYS: Record<string, string> = {
  mod: '⌘',
  meta: '⌘',
  command: '⌘',
  control: '⌃',
  ctrl: '⌃',
  alt: '⌥',
  option: '⌥',
  shift: '⇧',
  enter: '↵',
  space: 'Space',
  tab: 'Tab',
  escape: 'Esc',
}

const OTHER_KEYS: Record<string, string> = {
  mod: 'Ctrl',
  meta: 'Win',
  command: 'Ctrl',
  control: 'Ctrl',
  ctrl: 'Ctrl',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  enter: 'Enter',
  space: 'Space',
  tab: 'Tab',
  escape: 'Esc',
}

export const isMacPlatform = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)
