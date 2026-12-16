<script setup lang="ts">
import { computed, inject } from 'vue'
import { useFileLinks } from '@/composables/useFileLinks'
import FileLink from './FileLink.vue'
import { INSIDE_LINK } from './insideLink'

// Comark passes the parsed node: [tag, attributes, ...children].
const props = defineProps<{ __node?: unknown[] }>()
const links = useFileLinks()
const insideLink = inject(INSIDE_LINK, false)
const target = computed(() => {
  const children = props.__node?.slice(2) ?? []
  if (insideLink || !children.every((child) => typeof child === 'string')) return null
  return links.find(children.join(''))
})
</script>

<template>
  <FileLink v-if="target" :target="target"><code><slot /></code></FileLink>
  <code v-else><slot /></code>
</template>
