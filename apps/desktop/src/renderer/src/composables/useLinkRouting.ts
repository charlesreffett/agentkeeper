import { onBeforeUnmount, onMounted } from 'vue'
import { toast } from 'vue-sonner'
import { openBrowserTab } from '@/composables/useBrowserTabs'
import { useSessionStore } from '@/stores/sessions'
import { t } from '@/i18n'

const isMac = /Mac/i.test(navigator.platform)

/** Sends every web link clicked in the app through the user's link rules. */
export function useLinkRouting(panelAvailable: () => boolean): void {
  const sessions = useSessionStore()
  const canOpenInApp = () => panelAvailable() && !!sessions.currentSession

  async function openInApp(url: string) {
    if (!canOpenInApp()) return window.agentkeeper.links.openExternal(url)
    await openBrowserTab(sessions.currentSession!, url)
  }

  function report(error: unknown) {
    toast.error(t('shell.browser.failed'), { description: error instanceof Error ? error.message : String(error) })
  }

  async function follow(url: string, invert: boolean) {
    try {
      const result = await window.agentkeeper.links.open({ url, invert, inAppAvailable: canOpenInApp() })
      if (result === 'in-app') await openInApp(url)
    } catch (error) {
      report(error)
    }
  }

  function onClick(event: MouseEvent) {
    if (event.defaultPrevented || event.button > 1) return
    const link = (event.target as Element | null)?.closest?.('a[href]')
    const href = link?.getAttribute('href')
    if (!href || !/^https?:\/\//i.test(href)) return
    event.preventDefault()
    void follow(href, isMac ? event.metaKey : event.ctrlKey)
  }

  let off: (() => void) | null = null
  onMounted(() => {
    document.addEventListener('click', onClick)
    document.addEventListener('auxclick', onClick)
    off = window.agentkeeper.links.onOpenInApp((url) => { void openInApp(url).catch(report) })
  })
  onBeforeUnmount(() => {
    document.removeEventListener('click', onClick)
    document.removeEventListener('auxclick', onClick)
    off?.()
  })
}
