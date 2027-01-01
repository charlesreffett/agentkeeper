<script setup lang="ts">
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import { Monitor } from 'lucide-vue-next'
import { Plus, ServerIcon } from '@/components/icons/app-icons'
import type { RuntimeGraph } from '@/lib/runtimeMap'
import { runtimeDotClass, runtimeRouteLabel } from '@/lib/runtimeState'
import { LOCAL_RUNTIME_ID } from '@shared/runtime-identity'
import { t } from '@/i18n'
import RuntimeLinkMenu from './RuntimeLinkMenu.vue'

const props = defineProps<{ graph: RuntimeGraph; selected: string | null }>()
const emit = defineEmits<{ select: [id: string]; link: [from: string, to: string] }>()
const names = computed(() => new Map(props.graph.nodes.map(node => [node.id, node.label])))
const rows = computed(() => props.graph.nodes.map(node => ({ node, links: props.graph.links.filter(link => link.from === node.id) })))
</script>

<template>
  <ul class="divide-y" data-testid="runtime-list">
    <li v-for="{ node, links } in rows" :key="node.id" class="px-4 py-3 first:rounded-t-lg" :class="selected === node.id && 'bg-muted/50'"
      :data-testid="node.runtime ? 'runtime-row' : 'runtime-unadded'" :data-runtime-id="node.id" :data-state="node.runtime?.state">
      <div class="flex items-center gap-3">
        <button type="button" class="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="runtime-label" :aria-pressed="selected === node.id" @click="emit('select', node.id)">
          <span class="grid size-8 shrink-0 place-items-center rounded-md bg-accent"><component :is="node.id === LOCAL_RUNTIME_ID ? Monitor : ServerIcon" class="size-4" /></span>
          <span class="min-w-0">
            <span class="block truncate text-sm font-medium">{{ node.label }}</span>
            <span class="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span v-if="node.runtime" class="size-1.5 shrink-0 rounded-full" :class="runtimeDotClass(node.runtime)" aria-hidden="true" />
              <span class="truncate">{{ node.runtime ? runtimeRouteLabel(node.runtime) : t('settings.machineLinks.notAdded') }}</span>
            </span>
          </span>
        </button>
        <RuntimeLinkMenu v-if="node.known && graph.nodes.length > 1" :node="node" :graph="graph" @link="(from, to) => emit('link', from, to)">
          <Button size="sm" variant="outline" class="h-7 gap-1 px-2.5 text-xs" data-testid="runtime-link" :aria-label="t('settings.machineLinks.sendTo', { label: node.label })">
            <Plus class="size-3" />{{ t('settings.machineLinks.linkAction') }}
          </Button>
        </RuntimeLinkMenu>
      </div>
      <ul v-if="links.length" class="mt-1 pl-9 text-xs">
        <li v-for="link in links" :key="link.id">
          <button type="button" class="flex w-full justify-between gap-3 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :class="selected === link.id && 'bg-accent'" data-testid="runtime-edge" :aria-pressed="selected === link.id" @click="emit('select', link.id)">
            <span class="truncate">→ {{ names.get(link.to) }}</span>
            <span class="shrink-0" :class="link.trouble ? 'text-warning' : 'text-muted-foreground'">
              {{ t(`settings.machineLinks.accessShort.${link.access}`) }}<template v-if="link.trouble"> · {{ t(`settings.machineLinks.${link.trouble}`) }}</template>
            </span>
          </button>
        </li>
      </ul>
      <p v-else-if="node.runtime && !node.known && graph.nodes.length > 1" class="mt-1 pl-11 text-xs text-muted-foreground">{{ t('settings.machineLinks.unknownLinks') }}</p>
    </li>
  </ul>
</template>
