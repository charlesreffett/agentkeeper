<script setup lang="ts">
import { computed } from 'vue'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { runtimeRouteLabel } from '@/lib/runtimeState'
import type { MapNode, RuntimeGraph } from '@/lib/runtimeMap'
import { t } from '@/i18n'

const props = defineProps<{ node: MapNode; graph: RuntimeGraph }>()
const emit = defineEmits<{ link: [from: string, to: string] }>()
defineSlots<{ default(): unknown }>()

const targets = computed(() => props.graph.nodes.filter(node => node.runtime && node.id !== props.node.id).map(node => {
  const linked = props.graph.links.some(link => link.from === props.node.id && link.to === node.id)
  const ready = node.runtime!.state === 'connected' && node.known
  return { node, disabled: linked || !ready, note: linked ? t('settings.machineLinks.alreadyLinked') : runtimeRouteLabel(node.runtime!) }
}))
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child><slot /></DropdownMenuTrigger>
    <DropdownMenuContent align="start" class="w-60">
      <DropdownMenuLabel class="text-xs font-normal text-muted-foreground">{{ t('settings.machineLinks.sendTo', { label: node.label }) }}</DropdownMenuLabel>
      <DropdownMenuItem v-for="target in targets" :key="target.node.id" :disabled="target.disabled" class="justify-between gap-3"
        data-testid="runtime-link-target" @select="emit('link', node.id, target.node.id)">
        <span class="truncate">{{ target.node.label }}</span>
        <span class="shrink-0 text-xs text-muted-foreground">{{ target.note }}</span>
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
