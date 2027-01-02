<script setup lang="ts">
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import { Monitor } from 'lucide-vue-next'
import { Plus, ServerIcon } from '@/components/icons/app-icons'
import { LABEL_WIDTH, NODE_WIDTH, reachOf, type LinkAccess, type MapEdge, type MapLayout, type MapNode, type RuntimeGraph } from '@/lib/runtimeMap'
import { runtimeDotClass, runtimeRouteLabel } from '@/lib/runtimeState'
import { LOCAL_RUNTIME_ID } from '@shared/runtime-identity'
import { t } from '@/i18n'
import RuntimeLinkMenu from './RuntimeLinkMenu.vue'

const props = defineProps<{ graph: RuntimeGraph; layout: MapLayout; selected: string | null; linking?: boolean }>()
const emit = defineEmits<{ select: [id: string]; link: [from: string, to: string] }>()

const WEIGHT: Record<LinkAccess, number> = { discovery: 1.5, read: 1.5, edit: 2.25, full: 3.5 }
const nodes = computed(() => new Map(props.graph.nodes.map(node => [node.id, node])))
const selectedEdge = computed(() => props.graph.edges.find(edge => edge.links.some(link => link.id === props.selected)))
const reached = computed(() => {
  const links = new Set<string>()
  const ids = new Set<string>()
  if (selectedEdge.value) {
    ids.add(selectedEdge.value.from).add(selectedEdge.value.to)
  } else if (props.selected) {
    ids.add(props.selected)
    for (const { link } of reachOf(props.graph, props.selected).hops) {
      links.add(link.id)
      if (!link.trouble) ids.add(link.to)
    }
  }
  return { links, ids }
})
const isLit = (edge: MapEdge) => edge === selectedEdge.value || edge.links.some(link => reached.value.links.has(link.id))

const lines = computed(() => props.layout.edges.map(shape => {
  const edge = props.graph.edges.find(edge => edge.id === shape.id)!
  const lit = isLit(edge)
  const trunk = lit ? 'var(--brand)' : props.selected ? 'var(--map-quiet)' : 'var(--map-line)'
  return { shape, edge, lit, trunk, branch: edge.trouble ? 'var(--warning)' : trunk }
  // Lit lines go last, so a shared trunk shows the whole lit path.
}).sort((a, b) => Number(a.lit) - Number(b.lit)))

function edgeLabel(edge: MapEdge) {
  const names = { from: nodes.value.get(edge.from)!.label, to: nodes.value.get(edge.to)!.label }
  const text = `${names.from} ${edge.links.length > 1 ? '↔' : '→'} ${names.to}: ${t(`settings.machineLinks.accessShort.${edge.access}`)}`
  return edge.trouble ? `${text}, ${t(`settings.machineLinks.${edge.trouble}`)}` : text
}
const isSelected = (node: MapNode) => node.id === props.selected
</script>

<template>
  <div class="runtime-map max-h-[28rem] overflow-auto rounded-t-lg" data-testid="runtime-map">
    <div class="relative min-w-full" :style="{ width: `${layout.width}px`, height: `${layout.height}px` }">
      <svg class="absolute inset-0 size-full" aria-hidden="true">
        <g v-for="{ shape, edge, trunk, branch } in lines" :key="shape.id">
          <path :d="shape.trunk" fill="none" :stroke="trunk" stroke-width="2" />
          <path :d="shape.branch" fill="none" :stroke="branch" :stroke-width="WEIGHT[edge.access]" :stroke-dasharray="edge.trouble ? '6 5' : undefined" />
          <path v-for="head in shape.heads" :key="head" :d="head" :fill="branch" />
          <path :d="shape.branch" fill="none" stroke="transparent" stroke-width="22" class="cursor-pointer" @click="emit('select', edge.links[0]!.id)" />
        </g>
      </svg>
      <div v-for="id in layout.order" :key="id"
        class="absolute rounded-lg border bg-card shadow-sm transition-[border-color,opacity] motion-reduce:transition-none"
        :class="[
          isSelected(nodes.get(id)!) ? 'border-brand ring-2 ring-brand/35' : reached.ids.has(id) ? 'border-brand' : selected && 'opacity-70',
          !nodes.get(id)!.runtime && 'border-dashed shadow-none',
        ]"
        :style="{ left: `${layout.nodes[id]!.x}px`, top: `${layout.nodes[id]!.y}px`, width: `${NODE_WIDTH}px`, height: `${layout.nodes[id]!.height}px` }"
        :data-testid="nodes.get(id)!.runtime ? 'runtime-row' : 'runtime-unadded'" :data-runtime-id="id" :data-state="nodes.get(id)!.runtime?.state">
        <button type="button" class="flex size-full items-center gap-2.5 rounded-lg px-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="runtime-label" :aria-pressed="isSelected(nodes.get(id)!)" :title="nodes.get(id)!.label" @click="emit('select', id)">
          <span class="grid size-7 shrink-0 place-items-center rounded-md bg-accent">
            <component :is="id === LOCAL_RUNTIME_ID ? Monitor : ServerIcon" class="size-4" />
          </span>
          <span class="min-w-0">
            <span class="block truncate text-[13px] font-semibold leading-5">{{ nodes.get(id)!.label }}</span>
            <span class="flex items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
              <span v-if="nodes.get(id)!.runtime" class="size-1.5 shrink-0 rounded-full" :class="runtimeDotClass(nodes.get(id)!.runtime!)" aria-hidden="true" />
              <span class="truncate">{{ nodes.get(id)!.runtime ? runtimeRouteLabel(nodes.get(id)!.runtime!) : t('settings.machineLinks.notAdded') }}</span>
            </span>
          </span>
        </button>
        <RuntimeLinkMenu v-if="nodes.get(id)!.known" :node="nodes.get(id)!" :graph="graph" @link="(from, to) => emit('link', from, to)">
          <button type="button" class="absolute -bottom-3 left-3 grid size-6 place-items-center rounded-full border border-[--map-line] bg-card text-muted-foreground hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-primary data-[state=open]:text-primary-foreground"
            data-testid="runtime-link" :aria-label="t('settings.machineLinks.sendTo', { label: nodes.get(id)!.label })" :title="t('settings.machineLinks.sendTo', { label: nodes.get(id)!.label })">
            <Plus class="size-3" />
          </button>
        </RuntimeLinkMenu>
      </div>
      <button v-for="{ shape, edge, lit, branch } in lines" :key="shape.id" type="button"
        class="absolute -translate-x-1/2 -translate-y-1/2 truncate rounded-md border px-2 py-1 text-[11px] leading-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :class="edge === selectedEdge ? 'bg-brand text-brand-foreground' : 'bg-background hover:bg-accent'"
        :style="{ left: `${shape.label.x}px`, top: `${shape.label.y}px`, maxWidth: `${LABEL_WIDTH}px`, borderColor: lit || edge.trouble ? branch : 'var(--map-line)', color: edge !== selectedEdge && (lit || edge.trouble) ? branch : undefined }"
        data-testid="runtime-edge" :aria-pressed="edge === selectedEdge" :aria-label="edgeLabel(edge)" :title="edgeLabel(edge)" @click="emit('select', edge.links[0]!.id)">
        {{ t(`settings.machineLinks.accessShort.${edge.access}`) }}
      </button>
    </div>
    <div v-if="!graph.edges.length && !linking" class="flex flex-col items-center gap-2.5 px-4 pb-5 text-center">
      <p class="text-sm text-muted-foreground">{{ t('settings.machineLinks.noneYet') }}</p>
      <RuntimeLinkMenu v-if="nodes.get(LOCAL_RUNTIME_ID)?.known" :node="nodes.get(LOCAL_RUNTIME_ID)!" :graph="graph" @link="(from, to) => emit('link', from, to)">
        <Button size="sm">{{ t('settings.machineLinks.configure') }}</Button>
      </RuntimeLinkMenu>
    </div>
  </div>
</template>

<style scoped>
.runtime-map {
  --map-line: color-mix(in oklab, var(--muted-foreground) 65%, var(--background));
  --map-quiet: color-mix(in oklab, var(--muted-foreground) 40%, var(--background));
  background: radial-gradient(circle, var(--border) 1px, transparent 1px) 0 0 / 20px 20px;
}
</style>
