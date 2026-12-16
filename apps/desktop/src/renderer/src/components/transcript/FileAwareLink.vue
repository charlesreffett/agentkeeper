<script setup lang="ts">
import { computed, provide } from 'vue'
import { useFileLinks } from '@/composables/useFileLinks'
import FileLink from './FileLink.vue'
import { INSIDE_LINK } from './insideLink'

const props = defineProps<{ href?: string }>()
provide(INSIDE_LINK, true)
const links = useFileLinks()
const target = computed(() => {
  if (!props.href) return null
  let href = props.href
  try { href = decodeURIComponent(href) } catch { /* A stray % is part of the name. */ }
  return links.find(href, true)
})
</script>

<template>
  <FileLink v-if="target" :target="target"><slot /></FileLink>
  <a v-else :href="href"><slot /></a>
</template>
