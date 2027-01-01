<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import { BALANCE_DRAFTS, balanceDrafts } from '@/lib/linkedProjects'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { Plus, RefreshCw } from '@/components/icons/app-icons'
import { useRuntimeConnections } from '@/composables/useRuntimes'
import { ipcErrorMessage } from '@/lib/ipcError'
import { runtimeFailureText } from '@/lib/runtimeFailure'
import { layoutRuntimeMap, type MapLink, type MapNode } from '@/lib/runtimeMap'
import { runtimeDotClass, runtimeRouteLabel } from '@/lib/runtimeState'
import type { RuntimeLinks } from '@/composables/useRuntimeLinks'
import { useRuntimesStore } from '@/stores/runtimes'
import type { RuntimeInfo } from '@shared/ipc-contract'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'
import RuntimeForm from './RuntimeForm.vue'
import RuntimeProblems from './RuntimeProblems.vue'
import RuntimeLinkDetails from './RuntimeLinkDetails.vue'
import RuntimeLinkForm from './RuntimeLinkForm.vue'
import RuntimeList from './RuntimeList.vue'
import RuntimeMap from './RuntimeMap.vue'

const balance = ref(balanceDrafts())
watch(balance, enabled => localStorage.setItem(BALANCE_DRAFTS, String(enabled)))
const props = defineProps<{ links: RuntimeLinks }>()
/** The runtime or link shown below the map. Viewing one changes nothing about where sessions run. */
const selected = defineModel<string>({ required: true })
defineSlots<{ details(props: { node: MapNode; runtime: RuntimeInfo }): unknown }>()
const runtimes = useRuntimesStore()
const { reconnect } = useRuntimeConnections()

const MAP_VIEW = 'agentkeeper:runtimes-view'
const view = ref<'map' | 'list'>(localStorage.getItem(MAP_VIEW) === 'list' ? 'list' : 'map')
watch(view, value => localStorage.setItem(MAP_VIEW, value))
const frame = useTemplateRef<HTMLElement>('frame')
const { width } = useElementSize(frame)
const layout = computed(() => layoutRuntimeMap(props.links.graph.nodes.map(node => node.id), props.links.graph.edges))
const mapFits = computed(() => props.links.graph.nodes.length > 1 && width.value >= layout.value.width)
const showMap = computed(() => mapFits.value && view.value === 'map')

const pairing = ref<{ from: string; to: string } | null>(null)
const editing = ref<string | null>(null)
const edge = computed(() => props.links.graph.edges.find(edge => edge.links.some(link => link.id === selected.value)))
const node = computed(() => props.links.graph.nodes.find(node => node.id === selected.value))
watch([edge, node], ([edge, node], [previous]) => {
  if (edge || node || !runtimes.list.length) return
  selected.value = previous && props.links.graph.nodes.some(({ id }) => id === previous.from) ? previous.from : LOCAL_RUNTIME_ID
})

function select(id: string) {
  selected.value = id
  pairing.value = editing.value = null
}
function startLink(from: string, to: string) {
  select(from)
  pairing.value = { from, to }
}
function editLink(link: MapLink) {
  select(link.id)
  editing.value = link.id
}
function linked() {
  const ends = pairing.value
  pairing.value = null
  if (ends) void props.links.refresh(ends.from, ends.to)
}

const form = ref<{ runtime: RuntimeInfo | null } | null>(null)
function edit(runtime: RuntimeInfo | null) {
  form.value = { runtime }
}

async function run(action: Promise<unknown>) {
  try { await action } catch (error) { toast.error(ipcErrorMessage(error)) }
}

defineExpose({ edit, editLink })
</script>

<template>
  <section class="space-y-3" aria-labelledby="runtime-connection-heading" data-testid="runtime-connection">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0 flex-1 basis-72">
        <h2 id="runtime-connection-heading" class="text-sm font-semibold" :data-setting-key="'settings.runtime.title'">{{ t('settings.runtime.title') }}</h2>
        <p class="text-sm text-muted-foreground" :data-setting-key="'settings.runtime.target'">{{ t('settings.runtime.description') }}</p>
      </div>
      <div v-if="mapFits" class="flex rounded-md bg-muted p-0.5 text-xs" role="group" :aria-label="t('settings.machineLinks.view')">
        <button v-for="option in (['map', 'list'] as const)" :key="option" type="button" class="rounded px-3 py-1" :data-testid="`runtimes-${option}`"
          :class="view === option ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground'" :aria-pressed="view === option" @click="view = option">{{ t(`settings.machineLinks.${option}View`) }}</button>
      </div>
      <Button v-if="!form" size="sm" variant="outline" class="shrink-0 gap-1.5" data-testid="runtime-add" @click="edit(null)"><Plus class="size-3.5" />{{ t('settings.runtime.add') }}</Button>
    </div>

    <div ref="frame" class="rounded-lg border">
      <RuntimeMap v-if="showMap" :graph="links.graph" :layout="layout" :selected="selected" :linking="!!pairing" @select="select" @link="startLink" />
      <RuntimeList v-else :graph="links.graph" :selected="selected" @select="select" @link="startLink" />
      <RuntimeLinkForm v-if="pairing" :key="`${pairing.from}-${pairing.to}`" :from="pairing.from" :to="pairing.to" @done="linked" @cancel="pairing = null" @changed="links.refresh(pairing.from, pairing.to)" />
      <RuntimeLinkDetails v-else-if="edge" v-model:editing="editing" :edge="edge" :links="links" />
      <section v-else-if="node" :key="node.id" class="space-y-3 border-t px-5 py-4" data-testid="runtime-details" :data-runtime-id="node.id">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h3 class="min-w-0 truncate text-sm font-semibold">{{ node.label }}</h3>
          <span v-if="node.runtime" class="flex items-center gap-1.5 text-xs text-muted-foreground" role="status"><span class="size-1.5 rounded-full" :class="runtimeDotClass(node.runtime)" aria-hidden="true" />{{ runtimeRouteLabel(node.runtime) }}</span>
          <Button v-if="node.runtime?.connection && (node.runtime.state === 'failed' || node.runtime.state === 'reconnecting')" size="sm" variant="outline" class="ml-auto gap-1.5" data-testid="runtime-retry" @click="run(reconnect.mutateAsync(node.runtime.id))"><RefreshCw class="size-3.5" />{{ t('settings.runtime.retry') }}</Button>
        </div>
        <template v-if="node.runtime">
          <RuntimeProblems v-if="node.runtime.problems?.length" :runtime="node.runtime" :problems="node.runtime.problems" />
          <template v-else>
            <p v-if="node.runtime.failure" class="text-xs text-destructive" data-testid="runtime-connection-failure">{{ runtimeFailureText(node.runtime.failure, node.runtime.kind) }}</p>
            <p v-if="node.runtime.error && node.runtime.state !== 'connected'" class="break-words text-xs text-destructive" data-testid="runtime-connection-error">{{ node.runtime.error }}</p>
          </template>
          <p v-if="node.runtime.limited" class="text-xs text-amber-700 dark:text-amber-400" data-testid="runtime-limited">{{ t('settings.runtime.limited') }}</p>
          <div v-if="node.runtime.outdated" class="text-xs text-amber-700 dark:text-amber-400" data-testid="runtime-outdated">
            <p class="font-medium">{{ t('settings.runtime.outdatedTitle', { label: node.label }) }}</p>
            <p v-if="!node.runtime.connection">{{ t('settings.runtime.outdatedLocal', { version: node.runtime.runtime?.version ?? '?', app: node.runtime.outdated.appVersion }) }}</p>
            <p v-else>
              {{ t('settings.runtime.outdatedDetail', { version: node.runtime.runtime?.version ?? '?', app: node.runtime.outdated.appVersion }) }}
              <template v-if="node.runtime.outdated.missing">{{ t('settings.runtime.outdatedMissing', { count: node.runtime.outdated.missing.length }) }}</template>
            </p>
          </div>
          <slot name="details" :node="node" :runtime="node.runtime" />
        </template>
        <div v-else class="flex flex-wrap items-center gap-3 text-sm">
          <p class="mr-auto text-muted-foreground">{{ t('settings.machineLinks.notAddedHint', { label: node.label }) }}</p>
          <Button v-if="!form" size="sm" @click="edit(null)">{{ t('settings.runtime.add') }}</Button>
        </div>
      </section>
    </div>

    <RuntimeForm v-if="form" :key="form.runtime?.id ?? ''" :runtime="form.runtime" @close="form = null" />
    <label v-if="runtimes.several" class="flex items-center gap-2 text-sm">
      <input v-model="balance" type="checkbox" />{{ t('settings.runtime.balance') }}
    </label>
  </section>
</template>
