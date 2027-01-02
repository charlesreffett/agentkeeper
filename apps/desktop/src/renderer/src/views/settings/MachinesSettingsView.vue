<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '@shared/runtime-identity'
import type { RuntimeInfo } from '@shared/ipc-contract'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import RuntimeConnectionDetails from '@/components/settings/RuntimeConnectionDetails.vue'
import RuntimeConnectionSection from '@/components/settings/RuntimeConnectionSection.vue'
import DelegationSettingsSection from '@/components/settings/DelegationSettingsSection.vue'
import EnvironmentsSettings from '@/components/settings/EnvironmentsSettings.vue'
import SharingSettings from '@/components/settings/SharingSettings.vue'
import { useRuntimeLinks } from '@/composables/useRuntimeLinks'
import { useRuntimesStore } from '@/stores/runtimes'
import { replaceSettingsRoute } from '@/lib/settingsNavigation'
import { t } from '@/i18n'

const route = useRoute()
const router = useRouter()
const runtimes = useRuntimesStore()
const links = useRuntimeLinks()
const section = useTemplateRef('section')
const panels = [
  { id: '', path: '/settings/machines', label: 'settings.machineLinks.title' },
  { id: 'connection', path: '/settings/machines/connection', label: 'settings.machineLinks.connection' },
  { id: 'environments', path: '/settings/machines/environments', label: 'settings.sections.environments' },
  { id: 'sharing', path: '/settings/machines/sharing', label: 'settings.sections.remote' },
] as const

const selected = ref<string>(LOCAL_RUNTIME_ID)
// Links and search results name a panel but no runtime, and a selected link has no panels.
watch(() => route.fullPath, () => {
  if (!runtimes.byId.has(selected.value)) selected.value = LOCAL_RUNTIME_ID
})

const panel = computed(() => String(route.params.panel ?? ''))
/** A runtime that is turned off or unreachable has only its connection to show. */
const panelFor = (runtime: RuntimeInfo) => runtimes.listed.includes(runtime) ? panel.value : 'connection'

function showEnvironments(manager: RuntimeId) {
  selected.value = manager
  void replaceSettingsRoute(router, '/settings/machines/environments')
}
</script>

<template>
  <SettingsPage :title="t('settings.sections.connections')" content-class="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
    <RuntimeConnectionSection ref="section" v-model="selected" :links="links">
      <template #details="{ node, runtime }">
        <nav v-if="runtimes.listed.includes(runtime)" class="flex flex-wrap gap-1 border-b" :aria-label="`${t('settings.runtime.scope')} ${runtime.label}`">
          <button v-for="item in panels" :key="item.path" type="button" :data-testid="`runtime-tab-${item.id || 'delegation'}`"
            class="border-b-2 px-3 py-2 text-sm hover:text-foreground"
            :class="panel === item.id ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground'"
            :aria-current="panel === item.id ? 'page' : undefined"
            @click="replaceSettingsRoute(router, item.path)">{{ t(item.label) }}</button>
        </nav>
        <RuntimeConnectionDetails v-if="panelFor(runtime) === 'connection'" :runtime="runtime" @edit="section?.edit($event)" @environments="showEnvironments" />
        <p v-else-if="runtimes.isOffline(runtime.id)" class="text-sm text-muted-foreground" role="status">{{ t('settings.runtime.scopeOffline', { label: runtime.label }) }}</p>
        <template v-else-if="panel === 'environments'">
          <p class="text-sm text-muted-foreground" :data-setting-key="'settings.sections.environments'">{{ t('environments.description') }}</p>
          <EnvironmentsSettings :runtime-id="runtime.id" />
        </template>
        <template v-else-if="panel === 'sharing'">
          <p class="text-sm text-muted-foreground" :data-setting-key="'settings.sections.remote'">{{ t('settings.pages.remoteDescription') }}</p>
          <SharingSettings :runtime-id="runtime.id" />
        </template>
        <DelegationSettingsSection v-else :node="node" :links="links" @edit="section?.editLink($event)" />
      </template>
    </RuntimeConnectionSection>
  </SettingsPage>
</template>
