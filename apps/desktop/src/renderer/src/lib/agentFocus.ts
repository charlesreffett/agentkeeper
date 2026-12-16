/** Chromium moves keyboard focus into a page that is clicked, even by an agent.
 *  This puts it back, so what the user types keeps going where they were typing.
 *  Self-contained: scripts/browser-e2e/tools.ts runs its source in a bare page. */
export function createFocusKeeper(): (pageElement: Element | null, clicking: boolean) => void {
  const returnTo = new Map<Element, Element | null>()
  return (pageElement, clicking) => {
    if (!pageElement) return
    const active = document.activeElement
    if (clicking) {
      // Null when the user is already working in this page: leave them there.
      // Another agent's click may be holding focus; return to where that one would.
      returnTo.set(pageElement, active === pageElement ? null : (active && returnTo.get(active)) ?? active)
      return
    }
    const target = returnTo.get(pageElement) as HTMLElement | null | undefined
    returnTo.delete(pageElement)
    if (!target || active !== pageElement) return
    ;(pageElement as HTMLElement).blur()
    target.focus({ preventScroll: true })
  }
}
