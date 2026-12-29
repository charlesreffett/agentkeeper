import { onBeforeUnmount, shallowRef, watch } from 'vue'
import { binding, canRepeat, matchShortcut, type KeyPress, type ShortcutId, type ShortcutOverrides } from '@shared/shortcuts'
import { isMacPlatform, shortcutKeys } from '@/lib/shortcutKeys'
import { useTerminalStore } from '@/stores/terminalStore'
import { useSettingsQuery } from './useSettingsQuery'

const overrides = shallowRef<ShortcutOverrides>({})
const handlers = new Map<ShortcutId, () => void>()
export const recorder = shallowRef<((event: KeyboardEvent) => void) | null>(null)

export function shortcut(id: ShortcutId) {
  return binding(id, overrides.value)
}

export function shortcutLabel(id: ShortcutId) {
  return shortcutKeys(shortcut(id), isMacPlatform).join(isMacPlatform ? '' : '+')
}

export function withShortcut(label: string, id: ShortcutId) {
  const keys = shortcutLabel(id)
  return keys ? `${label} (${keys})` : label
}

export function keyPress(event: KeyboardEvent): KeyPress {
  return {
    key: event.key, code: event.code, meta: event.metaKey, control: event.ctrlKey,
    shift: event.shiftKey, alt: event.altKey, isComposing: event.isComposing,
  }
}

export function eventShortcut(event: KeyboardEvent) {
  return matchShortcut(keyPress(event), isMacPlatform, overrides.value, useTerminalStore().focused ? 'terminal' : 'app')
}

export function useShortcut(id: ShortcutId, run: () => void) {
  handlers.set(id, run)
  onBeforeUnmount(() => {
    if (handlers.get(id) === run) handlers.delete(id)
  })
}

export function useShortcutDispatcher() {
  const { settings } = useSettingsQuery()
  watch(settings, value => { overrides.value = value?.shortcuts ?? {} }, { immediate: true })

  // xterm writes to the PTY and cancels keydown on its textarea. Claim
  // app commands before the event reaches it, including suppressed repeats.
  function dispatch(event: KeyboardEvent) {
    if (recorder.value) {
      event.preventDefault()
      event.stopImmediatePropagation()
      recorder.value(event)
      return
    }
    if (event.defaultPrevented || event.isComposing) return
    const id = eventShortcut(event)
    if (!id) return
    const run = handlers.get(id)
    if (!run) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!event.repeat || canRepeat(id)) run()
  }
  window.addEventListener('keydown', dispatch, true)
  onBeforeUnmount(() => window.removeEventListener('keydown', dispatch, true))
  onBeforeUnmount(window.agentkeeper.browser.onShortcut(({ action }) => {
    if (action !== 'find' && action !== 'address') handlers.get(action)?.()
  }))
}
