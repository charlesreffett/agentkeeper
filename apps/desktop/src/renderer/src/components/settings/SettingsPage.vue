<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue'
import { useRoute } from 'vue-router'
import PageHeader from '@/components/PageHeader.vue'

const route = useRoute()
const content = ref<HTMLElement>()
let observer: MutationObserver | undefined
let highlighted: HTMLElement | undefined
let timeout: ReturnType<typeof setTimeout> | undefined
function cleanup() {
  observer?.disconnect()
  clearTimeout(timeout)
  highlighted?.classList.remove('ring-2', 'ring-ring', 'rounded-sm')
}
watch(() => [route.hash, content.value], () => {
  cleanup()
  if (!route.hash || !content.value) return
  const key = route.hash.slice(1)
  const reveal = () => {
    const target = Array.from(content.value!.querySelectorAll<HTMLElement>('[data-setting-key]')).find(el => el.dataset.settingKey === key)
    if (!target) return false
    observer?.disconnect()
    highlighted = target
    target.scrollIntoView({ block: 'center' })
    target.setAttribute('tabindex', '-1')
    target.focus({ preventScroll: true })
    target.classList.add('ring-2', 'ring-ring', 'rounded-sm')
    return true
  }
  if (!reveal()) {
    observer = new MutationObserver(reveal)
    observer.observe(content.value, { childList: true, subtree: true })
    timeout = setTimeout(() => observer?.disconnect(), 10_000)
  }
}, { flush: 'post' })
onBeforeUnmount(cleanup)

defineProps<{ title: string; description?: string; contentClass?: string }>()
</script>

<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <PageHeader :title="title" :description="description">
      <template v-if="$slots.actions" #actions><slot name="actions" /></template>
    </PageHeader>
    <main ref="content" class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div :class="contentClass ?? 'mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6'"><slot /></div>
    </main>
    <slot name="footer" />
  </div>
</template>
