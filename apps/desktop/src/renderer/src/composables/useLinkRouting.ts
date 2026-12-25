import { onBeforeUnmount, onMounted } from 'vue'
import { toast } from 'vue-sonner'
import { openBrowserTab } from '@/composables/useBrowserTabs'
import { loopbackPort } from '@shared/browser'
import { LOCAL_RUNTIME_ID, runtimeOf, type RuntimeId } from '@shared/runtime-identity'
import { useSessionStore } from '@/stores/sessions'
import { t } from '@/i18n'

const isMac = /Mac/i.test(navigator.platform)

/** Sends every web link clicked in the app through the user's link rules. */
export function useLinkRouting(panelAvailable: () => boolean): void {
  const sessions = useSessionStore()
  const shownSession = () => (panelAvailable() ? sessions.currentSession : null)

  /** The machine a link came from: the view's own, else the session on screen, else this computer. */
  function runtimeOfLink(link: Element): RuntimeId {
    const marked = link.closest<HTMLElement>('[data-runtime-id]')?.dataset.runtimeId
    const session = shownSession()
    return marked ?? (session ? runtimeOf(session.localId) : LOCAL_RUNTIME_ID)
  }

  /** `localhost` in a tab is the session's machine, so another machine's address can't open there. */
  function canOpenInApp(url: string, runtimeId: RuntimeId): boolean {
    const session = shownSession()
    return !!session && (loopbackPort(url) === null || runtimeOf(session.localId) === runtimeId)
  }

  async function openInApp(url: string, runtimeId: RuntimeId) {
    if (!canOpenInApp(url, runtimeId)) return window.agentkeeper.links.openExternal(runtimeId, url)
    await openBrowserTab(sessions.currentSession!, url)
  }

  function report(error: unknown) {
    toast.error(t('shell.browser.failed'), { description: error instanceof Error ? error.message : String(error) })
  }

  async function follow(url: string, invert: boolean, runtimeId: RuntimeId) {
    try {
      const result = await window.agentkeeper.links.open({ url, invert, inAppAvailable: canOpenInApp(url, runtimeId), runtimeId })
      if (result === 'in-app') await openInApp(url, runtimeId)
    } catch (error) {
      report(error)
    }
  }

  function onClick(event: MouseEvent) {
    if (event.defaultPrevented || event.button > 1) return
    const link = (event.target as Element | null)?.closest?.('a[href]')
    const href = link?.getAttribute('href')
    if (!link || !href || !/^https?:\/\//i.test(href)) return
    event.preventDefault()
    void follow(href, isMac ? event.metaKey : event.ctrlKey, runtimeOfLink(link))
  }

  let off: (() => void) | null = null
  onMounted(() => {
    document.addEventListener('click', onClick)
    document.addEventListener('auxclick', onClick)
    off = window.agentkeeper.links.onOpenInApp((url) => { void openInApp(url, LOCAL_RUNTIME_ID).catch(report) })
  })
  onBeforeUnmount(() => {
    document.removeEventListener('click', onClick)
    document.removeEventListener('auxclick', onClick)
    off?.()
  })
}
