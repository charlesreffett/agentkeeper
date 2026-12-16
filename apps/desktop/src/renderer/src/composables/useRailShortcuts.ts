import { useEventListener } from '@vueuse/core'
import { onBeforeUnmount } from 'vue'
import { matchRailShortcut, type RailShortcut } from '@shared/rail-shortcuts'
import { isMacPlatform } from '@/lib/shortcutKeys'
import { useTerminalStore } from '@/stores/terminalStore'

/** Calls `run` for shortcuts pressed in the app or in a browser page. It returns whether it used one. */
export function useRailShortcuts(run: (action: RailShortcut) => boolean): void {
  const terminal = useTerminalStore()
  useEventListener(window, 'keydown', (event) => {
    if (event.defaultPrevented || event.repeat) return
    const action = matchRailShortcut({ key: event.key, code: event.code, meta: event.metaKey, control: event.ctrlKey, shift: event.shiftKey, alt: event.altKey }, isMacPlatform)
    // In a terminal, "close" is about the terminal, and Ctrl+W deletes a word.
    if (!action || (action === 'close' && terminal.focused)) return
    if (run(action)) event.preventDefault()
  })
  onBeforeUnmount(window.agentkeeper.browser.onShortcut(({ action }) => {
    if (action !== 'find' && action !== 'address') run(action)
  }))
}
