<script setup lang="ts">
import RuntimeSettings from '@/components/settings/RuntimeSettings.vue'
import { useRuntimesStore } from '@/stores/runtimes'
import PluginsView from '@/views/plugins/PluginsView.vue'

const runtimes = useRuntimesStore()
</script>
<template>
  <div class="h-full min-h-0 overflow-y-auto">
    <RuntimeSettings v-slot="{ runtimeId }" :class="{ 'p-4 sm:p-6': runtimes.several }">
      <PluginsView :runtime-id="runtimeId" />
    </RuntimeSettings>
  </div>
</template>
