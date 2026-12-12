interface DeliveryShortcutInput {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  isRunning: boolean
  platformModifier: 'meta' | 'ctrl'
}

export function deliveryShortcut(input: DeliveryShortcutInput): 'default' | 'opposite' | null {
  if (input.key !== 'Enter') return null
  // Shift+Enter is always the textarea's native newline action.
  if (input.shiftKey) return null

  const platformModifierPressed = input.platformModifier === 'meta' ? input.metaKey : input.ctrlKey
  const unsupportedModifierPressed = input.altKey
    || (input.platformModifier === 'meta' ? input.ctrlKey : input.metaKey)
  if (unsupportedModifierPressed) return null
  if (platformModifierPressed) return input.isRunning ? 'opposite' : 'default'
  return 'default'
}
