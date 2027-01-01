<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import type { RuntimeLinks } from '@/composables/useRuntimeLinks'
import type { MapEdge, MapLink } from '@/lib/runtimeMap'
import { formatters, t } from '@/i18n'
import RuntimeGrantFields, { type GrantFields } from './RuntimeGrantFields.vue'

const props = defineProps<{ edge: MapEdge; links: RuntimeLinks }>()
const editing = defineModel<string | null>('editing', { required: true })
const names = computed(() => new Map(props.links.graph.nodes.map(node => [node.id, node.label])))
const form = ref<GrantFields | null>(null)

const scopeOf = (grant: GrantFields) => (grant.state?.projects ?? [])
  .filter(project => grant.allProjects || grant.projectIds.includes(project.id)).map(project => project.id)

watch(editing, id => {
  const link = props.edge.links.find(link => link.id === id)
  const state = link?.inbound ? props.links.states[link.inbound] : undefined
  if (!link || !state) { form.value = null; return }
  const allowed = new Set(link.record.projects.map(project => project.id))
  const grant: GrantFields = reactive({
    state, access: link.access === 'discovery' ? 'read' : link.access, shared: !!link.record.policy?.shared, delegate: link.delegate,
    allProjects: state.projects.every(project => allowed.has(project.id)),
    projectIds: state.projects.filter(project => allowed.has(project.id)).map(project => project.id),
    validScope: computed(() => { const size = scopeOf(grant).length; return size > 0 && size <= 128 }),
  })
  form.value = grant
}, { immediate: true })

async function save(link: MapLink) {
  const grant = form.value
  if (!grant) return
  const saved = await props.links.update(link, {
    projectIds: scopeOf(grant),
    policy: { access: grant.access, shared: grant.shared, delegate: grant.delegate && grant.access === 'full' },
  })
  if (saved) editing.value = null
}

function remove(link: MapLink) {
  const peer = `${names.value.get(link.from)} → ${names.value.get(link.to)}`
  if (window.confirm(t('settings.machineLinks.confirmRemove', { peer }))) void props.links.remove(link)
}
</script>

<template>
  <div class="divide-y border-t" data-testid="runtime-link-details">
    <section v-for="link in edge.links" :key="link.id" class="[container-type:inline-size] space-y-3 px-5 py-4 text-sm">
      <div class="flex flex-wrap items-center gap-2">
        <h3 class="mr-auto min-w-0 break-words font-semibold">{{ names.get(link.from) }} → {{ names.get(link.to) }}</h3>
        <template v-if="editing !== link.id">
          <Button v-if="link.outbound" size="sm" variant="outline" :disabled="links.busy" @click="links.test(link)">{{ t('settings.machineLinks.test') }}</Button>
          <Button v-if="links.canUpdate(link)" size="sm" variant="outline" data-testid="runtime-link-edit" :disabled="links.busy" @click="editing = link.id">{{ t('settings.machineLinks.changeAccess') }}</Button>
          <Button size="sm" variant="outline" class="text-destructive" data-testid="runtime-link-remove" :disabled="links.busy" @click="remove(link)">{{ t('settings.machineLinks.remove') }}</Button>
        </template>
      </div>
      <form v-if="editing === link.id && form" class="space-y-4" @submit.prevent="save(link)">
        <fieldset :disabled="links.busy" class="min-w-0 space-y-4">
          <RuntimeGrantFields v-model="form" name="edit" :label="names.get(link.to)!" />
          <p class="text-xs text-muted-foreground">{{ t('settings.machineLinks.changeWorkers') }}</p>
          <div class="flex gap-2">
            <Button type="submit" size="sm" data-testid="runtime-link-save" :disabled="!form.validScope">{{ t('settings.machineLinks.saveAccess') }}</Button>
            <Button type="button" size="sm" variant="ghost" @click="editing = null">{{ t('common.action.cancel') }}</Button>
          </div>
        </fieldset>
      </form>
      <template v-else>
        <dl class="grid gap-x-5 gap-y-1.5 [@container_(min-width:32rem)]:grid-cols-[10rem_1fr] [&_dt]:text-muted-foreground">
          <dt>{{ t('settings.machineLinks.accessOn', { label: names.get(link.to) ?? '' }) }}</dt>
          <dd>{{ link.access === 'discovery' ? t('settings.machineLinks.discovery') : t(`settings.machineLinks.accessShort.${link.access}`) }}</dd>
          <dt>{{ t('settings.machineLinks.projects') }}</dt>
          <dd class="break-words">{{ link.record.projects.map(project => project.name).join(', ') || t('settings.machineLinks.none') }}</dd>
          <template v-if="link.record.policy">
            <dt>{{ t('settings.machineLinks.checkouts') }}</dt>
            <dd>{{ link.record.policy.shared ? t('settings.machineLinks.shared') : t('settings.machineLinks.isolated') }}</dd>
            <dt>{{ t('settings.machineLinks.passTitle') }}</dt>
            <dd>{{ t(link.delegate ? 'settings.machineLinks.passAllowed' : 'settings.machineLinks.passOff', { label: names.get(link.to) ?? '' }) }}</dd>
          </template>
          <dt>{{ t('settings.machineLinks.contact') }}</dt>
          <dd role="status">
            {{ link.record.lastContactAt ? formatters.relative(link.record.lastContactAt) : t('settings.machineLinks.never') }}
            <span v-if="link.trouble" class="text-warning"> · {{ t(`settings.machineLinks.${link.trouble}`) }}</span>
          </dd>
        </dl>
        <p v-if="link.trouble === 'stale'" class="text-xs text-warning">{{ t('settings.machineLinks.staleHint') }}</p>
        <p v-else-if="!links.canUpdate(link) && link.access !== 'discovery'" class="text-xs text-muted-foreground">{{ t('settings.machineLinks.changeNeeds') }}</p>
      </template>
    </section>
    <p v-if="links.error" role="alert" class="break-words px-5 py-3 text-sm text-destructive">{{ links.error }}</p>
  </div>
</template>
