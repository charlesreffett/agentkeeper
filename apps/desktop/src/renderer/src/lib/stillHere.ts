import type { Router } from 'vue-router'

/**
 * Remembers the current page. Slow work that ends in a navigation asks this first, so it does
 * not pull the user out of whatever they opened while it ran.
 */
export function stillHere(router: Router): () => boolean {
  const from = router.currentRoute.value.path
  return () => router.currentRoute.value.path === from
}
