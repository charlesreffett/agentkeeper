import { computed, ref, watch, type Ref } from 'vue'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { fitSidebarWidth } from '@/lib/sessionRail'
import { useRightPanelStore } from '@/stores/rightPanel'

/** Align title-bar content with its workspace column without reparenting pane content. */
export function useAppHeaderPosition(element: Ref<HTMLElement | null>, column?: 'chat') {
  const panel = useRightPanelStore()
  const bounds = ref({ left: 0, width: 0, clipRight: 0 })
  function measure() {
    const rect = element.value?.getBoundingClientRect()
    const actions = document.querySelector('[data-app-header-actions]')?.getBoundingClientRect()
    const workspace = element.value?.closest('[data-rail-space]')?.getBoundingClientRect()
    const chatRight = column === 'chat' && workspace && panel.sideVisible
      ? workspace.left + workspace.width * (1 - fitSidebarWidth(workspace.width, panel.width)) : rect?.right
    const right = Math.min(rect?.right ?? 0, chatRight ?? Infinity, actions?.left ?? innerWidth)
    if (rect) bounds.value = { left: rect.left, width: column === 'chat' ? Math.max(0, right - rect.left) : rect.width, clipRight: column === 'chat' ? 0 : Math.max(0, rect.right - right) }
  }
  useResizeObserver(element, measure)
  useEventListener(window, 'resize', measure)
  watch(() => [panel.width, panel.focused, panel.open, panel.sideVisible, panel.sessionId], measure, { flush: 'post' })
  const style = computed(() => ({ left: `${bounds.value.left}px`, width: `${bounds.value.width}px`, clipPath: `inset(0 ${bounds.value.clipRight}px 0 0)` })) // i18n-ignore: CSS clip-path
  const rightInset = computed(() => bounds.value.clipRight)
  return { style, rightInset }
}
