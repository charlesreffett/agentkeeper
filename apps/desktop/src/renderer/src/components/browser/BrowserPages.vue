<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { isSessionRoute } from '@/lib/settingsShell'
import { useBrowserPages } from '@/composables/useBrowserTabs'
import { createFocusKeeper } from '@/lib/agentFocus'
import { useRightPanelStore } from '@/stores/rightPanel'

// A <webview> loses its page when it moves in the DOM or is removed, so every
// page lives here for as long as its tab does. Only its CSS position changes.
const store = useRightPanelStore()
const pages = useBrowserPages()
const route = useRoute()
const visibleIds = computed(() => isSessionRoute(route.path) ? store.visibleBrowserIds : [])
watch(visibleIds, (ids) => void window.agentkeeper.browser.show(ids), { immediate: true })
watch(() => store.sessionId, async (id) => {
  if (id) store.syncBrowserPanes(id, await window.agentkeeper.browser.list(id))
}, { immediate: true })
onBeforeUnmount(window.agentkeeper.browser.onChanged(event => store.syncBrowserPanes(event.sessionLocalId, event.tabs, event.activate)))
function position(id: string) {
  const anchor = `--browser-page-${id}`
  // i18n-ignore: CSS anchor positioning expressions, not user-facing text.
  return { top: `anchor(${anchor} top, 0px)`, right: `anchor(${anchor} right, 0px)`, bottom: `anchor(${anchor} bottom, 0px)`, left: `anchor(${anchor} left, 0px)` }
}

onBeforeUnmount(() => { void window.agentkeeper.browser.show([]) })

const keepFocus = createFocusKeeper()
onBeforeUnmount(window.agentkeeper.browser.onAgentClick(({ tabId, clicking }) => {
  keepFocus(document.querySelector(`[data-browser-tab="${tabId}"]`), clicking)
  void window.agentkeeper.browser.agentClickNoted(tabId)
}))

// A page takes every pointer event over it, even from an element that captured
// the pointer. A drag that starts in the app has to be able to cross one.
const pressed = ref(false)
useEventListener(window, 'pointerdown', (event) => { pressed.value = event.button === 0 }, { capture: true })
// The release can go missing, for example into a native menu.
useEventListener(window, 'pointermove', (event) => { if (!event.buttons) pressed.value = false }, { capture: true, passive: true })
useEventListener(window, ['pointerup', 'pointercancel'], () => { pressed.value = false }, { capture: true })
// Not captured: that would also report every element in the app losing focus.
useEventListener(window, 'blur', () => { pressed.value = false })

function closed(tabId: string) {
  void window.agentkeeper.browser.close(tabId)
}
</script>

<template>
  <webview
    v-for="page in pages"
    :key="page.src"
    :src="page.src"
    allowpopups
    :tabindex="visibleIds.includes(page.tabId) ? 0 : -1"
    :aria-hidden="!visibleIds.includes(page.tabId)"
    :data-browser-tab="page.tabId"
    class="page"
    :style="visibleIds.includes(page.tabId) ? position(page.tabId) : undefined"
    :class="[visibleIds.includes(page.tabId) ? 'shown' : page.owner === 'agent' ? 'parked' : 'hidden-page', (pressed || store.draggingPane) && 'pointer-events-none']"
    @focus="store.activeTab = `browser:${page.tabId}`"
    @close="closed(page.tabId)"
  />
</template>

<style scoped>
.page {
  position: absolute;
  z-index: 1;
  background: white;
}
.shown,
.hidden-page {
  inset: anchor(--browser-page top, 0px) anchor(--browser-page right, 0px) anchor(--browser-page bottom, 0px) anchor(--browser-page left, 0px);
}
.hidden-page {
  visibility: hidden;
}
/* Chromium stops painting and screenshots for a page that is fully hidden or off
   screen, and agents need both. One pixel stays inside the window's corner. */
.parked {
  top: calc(100% - 1px);
  left: calc(100% - 1px);
  width: 1280px;
  height: 800px;
  pointer-events: none;
}
</style>
