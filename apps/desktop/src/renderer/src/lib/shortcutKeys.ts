import { t } from '@/i18n'
import type { MessageKey } from '@shared/i18n/messages'

/**
 * Turn a shortcut like `Mod+Enter` or `Alt+Space` into the individual key
 * caps a tooltip renders. `Mod` is Command on macOS and Control elsewhere.
 */
export function shortcutKeys(shortcut: string, mac: boolean): string[] {
  return shortcut
    .split('+')
    .map((key) => key.trim())
    .filter(Boolean)
    .map((key) => keyCap(key, mac))
}

export function spokenShortcut(shortcut: string, mac: boolean): string {
  return shortcut.split('+').filter(Boolean).map(key =>
    mac && key === 'Mod' ? t('sessions.composer.keyCommand') : keyCap(key, false),
  ).join(' + ')
}

const MAC_SYMBOLS: Record<string, string> = {
  mod: '⌘',
  meta: '⌘',
  command: '⌘',
  control: '⌃',
  ctrl: '⌃',
  alt: '⌥',
  option: '⌥',
  shift: '⇧',
  enter: '↵',
}

// Key-cap names differ by language (French "Maj", "Échap"); symbols don't.
const NAMED_KEYS: Record<string, MessageKey> = {
  mod: 'shell.keys.ctrl',
  meta: 'shell.keys.win',
  command: 'shell.keys.ctrl',
  control: 'shell.keys.ctrl',
  ctrl: 'shell.keys.ctrl',
  alt: 'shell.keys.alt',
  option: 'shell.keys.alt',
  shift: 'shell.keys.shift',
  enter: 'shell.keys.enter',
  space: 'shell.keys.space',
  tab: 'shell.keys.tab',
  escape: 'shell.keys.escape',
}

function keyCap(key: string, mac: boolean): string {
  const id = key.toLowerCase()
  if (mac && MAC_SYMBOLS[id]) return MAC_SYMBOLS[id]
  const message = NAMED_KEYS[id]
  return message ? t(message) : key
}

export const isMacPlatform = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)
