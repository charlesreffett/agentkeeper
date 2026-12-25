<script setup lang="ts">
import { computed } from 'vue'
import type { PluginRecord } from '@shared/ipc-contract'
import { formatters, t } from '@/i18n'
import { pluginSetupGaps } from '@/lib/pluginSetup'
import { Button } from '@/components/ui/button'

const props = defineProps<{ plugin: PluginRecord; machine: string; canCopy: boolean }>()
const emit = defineEmits<{ settings: []; copy: [] }>()

const gaps = computed(() => pluginSetupGaps(props.plugin))
const message = computed(() => {
  const found = gaps.value
  if (!found) return ''
  if (found.required.length) return t('plugins.setup.missing', { machine: props.machine, items: formatters.value.list(found.required) })
  if (found.signInFailed) return t('plugins.setup.signInFailed', { machine: props.machine })
  return t('plugins.setup.optional', { machine: props.machine, items: formatters.value.list(found.optional) })
})
const urgent = computed(() => Boolean(gaps.value?.required.length || gaps.value?.signInFailed))
</script>

<template>
  <div v-if="gaps" class="flex flex-wrap items-center gap-2 text-xs" :class="urgent ? 'text-warning' : 'text-muted-foreground'" :data-testid="`plugin-setup-${plugin.id}`">
    <span>{{ message }}</span>
    <Button size="sm" variant="outline" class="h-6 px-2 text-xs text-foreground" @click="emit('settings')">{{ t('plugins.setup.openSettings') }}</Button>
    <Button v-if="canCopy && plugin.setup?.missingSettings.length" size="sm" variant="outline" class="h-6 px-2 text-xs text-foreground" @click="emit('copy')">{{ t('plugins.setup.copy') }}</Button>
  </div>
</template>
