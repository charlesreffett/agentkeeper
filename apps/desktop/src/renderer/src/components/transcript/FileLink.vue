<script setup lang="ts">
import type { FileTarget } from '@/lib/filePath'
import { useRightPanelStore } from '@/stores/rightPanel'

const props = defineProps<{ target: FileTarget }>()
const store = useRightPanelStore()
const open = () => store.openFile(props.target.path, props.target.line)
</script>

<template>
  <!-- Not a button: a long path has to wrap with the text around it. -->
  <a
    role="link"
    tabindex="0"
    class="cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    @click.stop="open"
    @keydown.enter.prevent="open"
  ><slot /></a>
</template>
