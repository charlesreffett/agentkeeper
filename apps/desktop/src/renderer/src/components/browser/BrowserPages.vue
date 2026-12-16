<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { onBeforeUnmount, ref, watch } from 'vue'
import { useBrowserPages } from '@/composables/useBrowserTabs'
import { createFocusKeeper } from '@/lib/agentFocus'
import { useRightPanelStore } from '@/stores/rightPanel'

// A <webview> loses its page when it moves in the DOM or is removed, so every
// page lives here for as long as its tab does. Only its CSS position changes.
const store = useRightPanelStore()
const pages = useBrowserPages()
watch(() => store.shownBrowserTab, (id) => void window.agentkeeper.browser.show(id), { immediate: true })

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
    :tabindex="page.tabId === store.shownBrowserTab ? 0 : -1"
    :aria-hidden="page.tabId !== store.shownBrowserTab"
    :data-browser-tab="page.tabId"
    class="page"
    :class="[page.tabId === store.shownBrowserTab ? 'shown' : page.owner === 'agent' ? 'parked' : 'hidden-page', pressed && 'pointer-events-none']"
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
