<script setup lang="ts">
import { TabsContent } from 'reka-ui'
import { cn } from '@/lib/utils'

const props = defineProps<{ value: string; class?: string; forceMount?: boolean }>()
</script>

<template>
  <TabsContent
    :value="value"
    :force-mount="forceMount"
    :class="cn(forceMount && 'data-[state=inactive]:hidden', 'mt-2 focus-visible:outline-none', props.class)"
  >
    <slot />
  </TabsContent>
</template>
