<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '@shared/runtime-identity'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import RuntimeConnectionSection from '@/components/settings/RuntimeConnectionSection.vue'
import DelegationSettingsSection from '@/components/settings/DelegationSettingsSection.vue'
import EnvironmentsSettings from '@/components/settings/EnvironmentsSettings.vue'
import SharingSettings from '@/components/settings/SharingSettings.vue'
import { useRuntimesStore } from '@/stores/runtimes'
import { replaceSettingsRoute } from '@/lib/settingsNavigation'
import { t } from '@/i18n'

const route = useRoute()
const router = useRouter()
const runtimes = useRuntimesStore()
const panels = [
  { path: '/settings/machines', label: 'settings.machineLinks.title' },
  { path: '/settings/machines/environments', label: 'settings.sections.environments' },
  { path: '/settings/machines/sharing', label: 'settings.sections.remote' },
] as const

const expanded = ref<RuntimeId | null>(null)
// Links and search results name a panel but no runtime.
watch(() => route.fullPath, () => {
  if (route.params.panel || route.hash === '#settings.machineLinks.title') expanded.value ??= LOCAL_RUNTIME_ID
}, { immediate: true })

function showEnvironments(manager: RuntimeId) {
  expanded.value = manager
  void replaceSettingsRoute(router, '/settings/machines/environments')
}
</script>

<template>
  <SettingsPage :title="t('settings.sections.connections')">
    <RuntimeConnectionSection v-model="expanded" @environments="showEnvironments">
      <template #details="{ runtime }">
        <nav class="flex flex-wrap gap-1 border-b" :aria-label="`${t('settings.runtime.scope')} ${runtime.label}`">
          <button v-for="panel in panels" :key="panel.path" type="button"
            class="border-b-2 px-3 py-2 text-sm hover:text-foreground"
            :class="route.path === panel.path ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground'"
            :aria-current="route.path === panel.path ? 'page' : undefined"
            @click="replaceSettingsRoute(router, panel.path)">{{ t(panel.label) }}</button>
        </nav>
        <p v-if="runtimes.isOffline(runtime.id)" class="text-sm text-muted-foreground" role="status">{{ t('settings.runtime.scopeOffline', { label: runtime.label }) }}</p>
        <template v-else-if="route.params.panel === 'environments'">
          <p class="text-sm text-muted-foreground" :data-setting-key="'settings.sections.environments'">{{ t('environments.description') }}</p>
          <EnvironmentsSettings :runtime-id="runtime.id" />
        </template>
        <template v-else-if="route.params.panel === 'sharing'">
          <p class="text-sm text-muted-foreground" :data-setting-key="'settings.sections.remote'">{{ t('settings.pages.remoteDescription') }}</p>
          <SharingSettings :runtime-id="runtime.id" />
        </template>
        <DelegationSettingsSection v-else :runtime-id="runtime.id" />
      </template>
    </RuntimeConnectionSection>
  </SettingsPage>
</template>
