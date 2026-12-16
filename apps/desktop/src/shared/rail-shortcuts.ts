/** Shortcuts for the session's right panel. A browser page has its own keyboard
 *  input, so the main process matches them there and the renderer elsewhere. */
export const RAIL_SHORTCUTS = {
  toggle: 'Mod+Shift+B', // i18n-ignore: key names
  files: 'Mod+Shift+E', // i18n-ignore: key names
  diff: 'Mod+Shift+D', // i18n-ignore: key names
  focus: 'Mod+Shift+F', // i18n-ignore: key names
  close: 'Mod+W', // i18n-ignore: key names
} as const
export type RailShortcut = keyof typeof RAIL_SHORTCUTS

export interface KeyPress {
  key: string
  code: string
  meta: boolean
  control: boolean
  shift: boolean
  alt: boolean
}

export function matchRailShortcut(press: KeyPress, mac: boolean): RailShortcut | null {
  const modifier = mac ? press.meta && !press.control : press.control && !press.meta
  if (!modifier || press.alt) return null
  // Cyrillic layouts report a Cyrillic key, so those fall back to the key's position.
  const letter = /^[a-z]$/i.test(press.key) ? press.key : /^Key([A-Z])$/.exec(press.code)?.[1]
  if (!letter) return null
  const pressed = `Mod+${press.shift ? 'Shift+' : ''}${letter.toUpperCase()}` // i18n-ignore: key names
  return (Object.keys(RAIL_SHORTCUTS) as RailShortcut[]).find((name) => RAIL_SHORTCUTS[name] === pressed) ?? null
}
