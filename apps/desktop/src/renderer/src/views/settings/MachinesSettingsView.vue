<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import type { RuntimeId } from '@shared/runtime-identity'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import RuntimeConnectionSection from '@/components/settings/RuntimeConnectionSection.vue'
import DelegationSettingsSection from '@/components/settings/DelegationSettingsSection.vue'
import EnvironmentsSettings from '@/components/settings/EnvironmentsSettings.vue'
import SharingSettings from '@/components/settings/SharingSettings.vue'
import { useSettingsRuntime } from '@/composables/useRuntimes'
import { useRuntimesStore } from '@/stores/runtimes'
import { replaceSettingsRoute } from '@/lib/settingsNavigation'
import { t } from '@/i18n'

const route = useRoute()
const router = useRouter()
const runtimes = useRuntimesStore()
const { runtimeId, offline } = useSettingsRuntime()
const panels = [
  { path: '/settings/machines', label: 'settings.machineLinks.title' },
  { path: '/settings/machines/environments', label: 'settings.sections.environments' },
  { path: '/settings/machines/sharing', label: 'settings.sections.remote' },
] as const

function showEnvironments(manager: RuntimeId) {
  runtimeId.value = manager
  void replaceSettingsRoute(router, '/settings/machines/environments')
}
</script>

<template>
  <SettingsPage :title="t('settings.sections.connections')">
    <RuntimeConnectionSection v-model="runtimeId" @environments="showEnvironments" />
    <div class="space-y-3">
      <h2 class="text-sm font-semibold">{{ t('settings.runtime.scope') }} · {{ runtimes.describe(runtimeId) }}</h2>
      <nav class="flex flex-wrap gap-1 border-b" :aria-label="t('settings.sections.connections')">
        <button v-for="panel in panels" :key="panel.path" type="button"
          class="border-b-2 px-3 py-2 text-sm hover:text-foreground"
          :class="route.path === panel.path ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground'"
          :aria-current="route.path === panel.path ? 'page' : undefined"
          @click="replaceSettingsRoute(router, panel.path)">{{ t(panel.label) }}</button>
      </nav>
    </div>
    <p v-if="offline" class="text-sm text-muted-foreground" role="status">{{ t('settings.runtime.scopeOffline', { label: runtimes.labelOf(runtimeId) }) }}</p>
    <div v-else :key="runtimeId" class="space-y-6">
      <template v-if="route.params.panel === 'environments'">
        <p class="text-sm text-muted-foreground" :data-setting-key="'settings.sections.environments'">{{ t('environments.description') }}</p>
        <EnvironmentsSettings :runtime-id="runtimeId" />
      </template>
      <template v-else-if="route.params.panel === 'sharing'">
        <p class="text-sm text-muted-foreground" :data-setting-key="'settings.sections.remote'">{{ t('settings.pages.remoteDescription') }}</p>
        <SharingSettings :runtime-id="runtimeId" />
      </template>
      <DelegationSettingsSection v-else :runtime-id="runtimeId" />
    </div>
  </SettingsPage>
</template>
