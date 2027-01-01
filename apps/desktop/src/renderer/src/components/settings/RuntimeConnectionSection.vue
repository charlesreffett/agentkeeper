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
import type { RuntimeInfo, SshConnectionInput } from '@shared/ipc-contract'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'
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
const { save, reconnect } = useRuntimeConnections()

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

interface Form { pairingLink: string; managedInstall: boolean; alternates?: string; id: RuntimeId | null; name: string; target: string; profile: string; remoteCommand: string; environment: boolean }
const form = ref<Form | null>(null)
const formError = ref<string | null>(null)
const FIELDS = ['name', 'target', 'profile', 'remoteCommand'] as const
// The rest of an environment's connection comes from the runtime that manages it.
const fields = computed(() => (form.value?.environment ? (['name'] as const) : FIELDS))
const saving = save.isPending
const canSave = computed(() => (!!form.value?.target.trim() || !!form.value?.pairingLink.trim()) && !saving.value)

function edit(runtime: RuntimeInfo | null) {
  const connection = runtime?.connection
  form.value = {
    pairingLink: '',
    managedInstall: !!connection?.managedInstall,
    alternates: connection?.instanceId && !connection.environment ? (connection.alternateTargets ?? []).join('\n') : undefined,
    id: runtime?.id ?? null,
    name: connection?.name ?? '',
    target: connection?.target ?? '',
    profile: connection?.profile ?? '',
    remoteCommand: connection?.remoteCommand ?? '',
    environment: !!connection?.environment,
  }
  formError.value = null
}

async function submit() {
  if (!form.value || !canSave.value) return
  const { id, target, ...optional } = form.value
  const input: SshConnectionInput = { target: target.trim() }
  if (optional.pairingLink.trim()) input.pairingLink = optional.pairingLink.trim()
  if (optional.managedInstall && !optional.remoteCommand.trim()) input.managedInstall = true
  const targets = optional.alternates?.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (targets?.length) input.alternateTargets = targets
  for (const key of ['name', 'profile', 'remoteCommand'] as const) if (optional[key].trim()) input[key] = optional[key].trim()
  formError.value = null
  try {
    await save.mutateAsync({ id, input })
    form.value = null
  } catch (error) {
    formError.value = ipcErrorMessage(error)
  }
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
          <p v-if="node.runtime.failure" class="text-xs text-destructive" data-testid="runtime-connection-failure">{{ runtimeFailureText(node.runtime.failure) }}</p>
          <p v-if="node.runtime.error && node.runtime.state !== 'connected'" class="break-words text-xs text-destructive" data-testid="runtime-connection-error">{{ node.runtime.error }}</p>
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

    <form v-if="form" class="space-y-3 rounded-lg border p-4" data-testid="runtime-form" @submit.prevent="submit">
      <h3 class="text-sm font-medium">{{ form.id ? t('settings.runtime.editTitle') : t('settings.runtime.addTitle') }}</h3>
      <div class="grid gap-2 sm:grid-cols-[10rem_1fr] sm:items-center">
        <template v-for="field in fields" :key="field">
          <label :for="`runtime-${field}`" class="text-xs font-medium">{{ t(`settings.runtime.${field}`) }}</label>
          <input
            :id="`runtime-${field}`"
            v-model="form[field]"
            :data-testid="`runtime-${field}`"
            type="text"
            spellcheck="false"
            autocomplete="off"
            :required="field === 'target' && !form.pairingLink"
            :placeholder="t(`settings.runtime.${field}Placeholder`)"
            class="rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :class="field !== 'name' && 'font-mono'"
          />
        </template>
      </div>
      <label v-if="!form.environment && (!form.id || form.alternates !== undefined)" class="block space-y-1 text-xs">
        <span>{{ t('settings.runtime.pairLink') }}</span>
        <input v-model="form.pairingLink" type="password" autocomplete="new-password" placeholder="agentkeeper://pair…" class="block w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm" />
      </label>
      <label v-if="!form.environment && !form.remoteCommand && form.target && !form.target.startsWith('https://')" class="flex items-center gap-2 text-xs">
        <input v-model="form.managedInstall" type="checkbox" />{{ t('settings.runtime.install') }}
      </label>
      <label v-if="form.alternates !== undefined" class="block space-y-1 text-xs">
        <span class="font-medium">{{ t('settings.runtime.alternateTargets') }}</span>
        <textarea v-model="form.alternates" rows="2" spellcheck="false" autocomplete="off" data-testid="runtime-alternates"
          class="block w-full rounded-md border border-input bg-background px-3 py-1.5 font-mono text-sm" />
        <span class="block text-muted-foreground">{{ t('settings.runtime.alternateHint') }}</span>
      </label>
      <p v-if="formError" class="text-xs text-destructive" role="alert" data-testid="runtime-form-error">{{ formError }}</p>
      <div class="flex items-center gap-2">
        <Button type="submit" size="sm" :disabled="!canSave" data-testid="runtime-save">{{ form.id ? t('common.action.save') : t('settings.runtime.connect') }}</Button>
        <Button type="button" size="sm" variant="ghost" @click="form = null">{{ t('common.action.cancel') }}</Button>
        <span v-if="!form.environment" class="text-xs text-muted-foreground">{{ t('settings.runtime.addNote') }}</span>
      </div>
    </form>
    <label v-if="runtimes.several" class="flex items-center gap-2 text-sm">
      <input v-model="balance" type="checkbox" />{{ t('settings.runtime.balance') }}
    </label>
  </section>
</template>
