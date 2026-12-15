import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { BrowserCommand, BrowserTab } from '@shared/browser'
import { isGeneralProject } from '@shared/ipc-contract'
import { queryKeys } from '@/lib/queryKeys'
import { useRightPanelStore } from '@/stores/rightPanel'

interface BrowserSession { localId: string; projectPath: string | null }

/** Opens a user tab and brings the browser panel forward. */
export async function openBrowserTab(session: BrowserSession, url: string): Promise<BrowserTab> {
  const store = useRightPanelStore()
  const projectPath = session.projectPath && !isGeneralProject(session.projectPath) ? session.projectPath : null
  const tab = await window.agentkeeper.browser.open({ sessionLocalId: session.localId, projectPath, url })
  store.browserTabs[session.localId] = tab.id
  store.reveal('browser')
  return tab
}

export function useBrowserTabs(session: () => BrowserSession | null) {
  const store = useRightPanelStore()
  const queryClient = useQueryClient()
  const sessionId = computed(() => session()?.localId ?? '')

  const query = useQuery({
    queryKey: computed(() => queryKeys.browser.tabs(sessionId.value)),
    queryFn: () => window.agentkeeper.browser.list(sessionId.value),
    enabled: computed(() => !!sessionId.value),
    staleTime: 0,
  })
  const tabs = computed(() => query.data.value ?? [])

  const off = window.agentkeeper.browser.onChanged((event) => {
    queryClient.setQueryData(queryKeys.browser.tabs(event.sessionLocalId), event.tabs)
    if (!event.activate) return
    // An agent opening a tab must not pull the user off the page they are on.
    const opened = event.tabs.find((tab) => tab.id === event.activate)
    const current = event.tabs.find((tab) => tab.id === store.browserTabs[event.sessionLocalId])
    if (opened?.owner === 'user' || !current || current.owner === 'agent') store.browserTabs[event.sessionLocalId] = event.activate
  })
  onBeforeUnmount(off)

  const active = computed<BrowserTab | null>(() => {
    const chosen = store.browserTabs[sessionId.value]
    if (chosen === null) return null
    return tabs.value.find((tab) => tab.id === chosen) ?? tabs.value.at(-1) ?? null
  })

  function select(tabId: string | null) {
    store.browserTabs[sessionId.value] = tabId
  }

  const go = useMutation({
    mutationFn: async (url: string) => {
      if (active.value) await window.agentkeeper.browser.navigate(active.value.id, url)
      else if (session()) await openBrowserTab(session()!, url)
    },
  })

  async function close(tab: BrowserTab) {
    if (active.value?.id === tab.id) {
      const index = tabs.value.findIndex((other) => other.id === tab.id)
      const neighbor = tabs.value[index + 1] ?? tabs.value[index - 1]
      store.browserTabs[sessionId.value] = neighbor?.id ?? null
    }
    await window.agentkeeper.browser.close(tab.id)
  }

  async function command(name: BrowserCommand) {
    if (active.value) await window.agentkeeper.browser.command(active.value.id, name)
  }

  return { sessionId, tabs, active, select, go, close, command }
}

/** True when app UI is drawn over the element. The native page view paints
 *  above all HTML, so it has to make way for menus and dialogs. */
function isCovered(element: HTMLElement, rect: DOMRect): boolean {
  for (const popper of document.querySelectorAll('[data-reka-popper-content-wrapper]')) {
    const other = popper.getBoundingClientRect()
    if (other.left < rect.right && other.right > rect.left && other.top < rect.bottom && other.bottom > rect.top) return true
  }
  const inset = 6
  const points: Array<[number, number]> = [
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
    [rect.left + inset, rect.top + inset],
    [rect.right - inset, rect.top + inset],
    [rect.left + inset, rect.bottom - inset],
    [rect.right - inset, rect.bottom - inset],
  ]
  return points.some(([x, y]) => {
    const top = document.elementFromPoint(x, y)
    return !!top && !element.contains(top) && !top.closest('[data-sonner-toaster]')
  })
}

/** Keeps a tab's native view aligned with `element`, and hidden when `tabId` is null. */
export function useBrowserViewport(element: Ref<HTMLElement | null>, tabId: () => string | null) {
  const store = useRightPanelStore()
  const covered = ref(false)
  let frame = 0
  let last = ''
  let timers: number[] = []

  function sync() {
    frame = 0
    const el = element.value
    const id = tabId()
    const rect = el?.getBoundingClientRect()
    covered.value = !!id && !!el && !!rect && isCovered(el, rect)
    const target = id && rect && rect.width > 0 && rect.height > 0 && !covered.value
      ? { tabId: id, bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }
      : null
    // Includes the pixel ratio: after a zoom the same CSS box is a different size.
    const key = JSON.stringify([target, window.devicePixelRatio])
    if (key === last) return
    last = key
    void window.agentkeeper.browser.show(target)
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(sync)
  }
  // Menus are inserted first and positioned or animated over the next frames.
  function scheduleOverlays() {
    schedule()
    timers.forEach(clearTimeout)
    timers = [80, 300].map((delay) => window.setTimeout(schedule, delay))
  }

  const resize = new ResizeObserver(schedule)
  const overlays = new MutationObserver(scheduleOverlays)
  watch(element, (el, previous) => {
    if (previous) resize.unobserve(previous)
    if (el) resize.observe(el)
    schedule()
  }, { immediate: true, flush: 'post' })
  watch(tabId, schedule, { flush: 'post' })
  watch(() => !!tabId(), (open) => { store.browserPageOpen = open }, { immediate: true })
  onMounted(() => {
    overlays.observe(document.body, { childList: true })
    window.addEventListener('resize', schedule)
  })
  onBeforeUnmount(() => {
    cancelAnimationFrame(frame)
    timers.forEach(clearTimeout)
    resize.disconnect()
    overlays.disconnect()
    window.removeEventListener('resize', schedule)
    store.browserPageOpen = false
    void window.agentkeeper.browser.show(null)
  })
  return { covered }
}
