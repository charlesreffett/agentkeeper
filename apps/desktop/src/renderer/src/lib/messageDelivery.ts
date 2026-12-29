import { matchShortcut, type KeyPress, type ShortcutOverrides } from '@shared/shortcuts'

export function deliveryShortcut(input: KeyPress, mac: boolean, isRunning: boolean, changes?: ShortcutOverrides): 'default' | 'opposite' | null {
  if (input.isComposing) return null
  if (input.key === 'Enter' && !input.shift && !input.control && !input.meta && !input.alt) return 'default'
  if (matchShortcut(input, mac, changes) !== 'delivery') return null
  return isRunning ? 'opposite' : 'default'
}
