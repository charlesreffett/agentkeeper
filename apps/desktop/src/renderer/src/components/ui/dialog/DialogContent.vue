<script setup lang="ts">
import { inject, onMounted, onUnmounted, type Ref } from 'vue'
import { cn } from '@/lib/utils'

// overlayClass lifts a dialog that can open on top of another one.
const props = defineProps<{ class?: string; overlayClass?: string }>()
const open = inject<Ref<boolean>>('dialogOpen')!

function close() { open.value = false }

function onKeyDown(e: KeyboardEvent) {
  // Reka popovers/menus dismiss on Escape from a window listener that runs
  // after this one and never preventDefaults, so defer to any open reka layer.
  if (e.key !== 'Escape' || !open.value || e.defaultPrevented) return
  // A closed layer can stay in the page while its exit animation waits to run.
  if (document.querySelector('[data-dismissable-layer]:not([data-state="closed"])')) return
  close()
}

onMounted(() => document.addEventListener('keydown', onKeyDown))
onUnmounted(() => document.removeEventListener('keydown', onKeyDown))
</script>

<template>
  <Teleport to="body">
    <div v-if="open" :class="cn('fixed inset-0 z-50 flex items-center justify-center', props.overlayClass)">
      <div class="fixed inset-0 bg-black/20 backdrop-blur-md" @click="close" />
      <div
        :class="cn('relative z-50 grid w-full max-w-md max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto rounded-lg border border-popover-border bg-popover p-6 shadow-dialog mx-4', props.class)"
        role="dialog"
        aria-modal="true"
      >
        <slot />
      </div>
    </div>
  </Teleport>
</template>
