import { computed, onBeforeUnmount, ref } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { BrowserCommand, BrowserPage, BrowserTab } from '@shared/browser'
import { isGeneralProject } from '@shared/ipc-contract'
import { queryKeys } from '@/lib/queryKeys'
import { useRightPanelStore } from '@/stores/rightPanel'

interface BrowserSession { localId: string; projectPath: string | null }

/** Opens a user tab and brings the browser panel forward. */
export async function openBrowserTab(session: BrowserSession, url: string, agent = false): Promise<BrowserTab> {
  const store = useRightPanelStore()
  const projectPath = session.projectPath && !isGeneralProject(session.projectPath) ? session.projectPath : null
  const tab = await window.agentkeeper.browser.open({ sessionLocalId: session.localId, projectPath, url, agent })
  store.browserTabs[session.localId] = tab.id
  store.syncBrowserPanes(session.localId, [...Object.values(store.browserPages).filter(page => page.sessionLocalId === session.localId && page.id !== tab.id), tab])
  store.reveal(`browser:${tab.id}`, session.localId)
  return tab
}

export function useBrowserTabs(session: () => BrowserSession | null, pageId?: () => string | undefined) {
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
    if (pageId?.()) return tabs.value.find(tab => tab.id === pageId()) ?? null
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

/** Every session's pages. Stays current for as long as the app runs. */
export function useBrowserPages() {
  const pages = ref<BrowserPage[]>([])
  let pushed = false
  const off = window.agentkeeper.browser.onPages((next) => {
    pushed = true
    pages.value = next
  })
  void window.agentkeeper.browser.pages().then((initial) => { if (!pushed) pages.value = initial })
  onBeforeUnmount(off)
  return pages
}
