import { describe, expect, it } from 'vitest'
import { deliveryShortcut } from './messageDelivery'

const press = (
  keys: Partial<Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>>,
  settings: Partial<{ isRunning: boolean; platformModifier: 'meta' | 'ctrl' }> = {},
) => deliveryShortcut({
  key: keys.key ?? 'Enter',
  metaKey: keys.metaKey ?? false,
  ctrlKey: keys.ctrlKey ?? false,
  altKey: keys.altKey ?? false,
  shiftKey: keys.shiftKey ?? false,
  isRunning: settings.isRunning ?? true,
  platformModifier: settings.platformModifier ?? 'meta',
})

describe('message delivery shortcuts', () => {
  it('uses Enter for the default and platform modifier+Enter for the opposite', () => {
    expect(press({})).toBe('default')
    expect(press({ metaKey: true })).toBe('opposite')
    expect(press({ ctrlKey: true }, { platformModifier: 'ctrl' })).toBe('opposite')
  })

  it('always leaves Shift+Enter to insert a newline', () => {
    expect(press({ shiftKey: true })).toBeNull()
    expect(press({ metaKey: true, shiftKey: true })).toBeNull()
    expect(press({ ctrlKey: true, shiftKey: true }, { platformModifier: 'ctrl' })).toBeNull()
  })

  it('ignores unrelated modified Enter shortcuts', () => {
    expect(press({ altKey: true })).toBeNull()
    expect(press({ ctrlKey: true })).toBeNull()
    expect(press({ metaKey: true }, { platformModifier: 'ctrl' })).toBeNull()
  })

  it('uses both Enter shortcuts to send when no turn is running', () => {
    expect(press({}, { isRunning: false })).toBe('default')
    expect(press({ metaKey: true }, { isRunning: false })).toBe('default')
  })
})
