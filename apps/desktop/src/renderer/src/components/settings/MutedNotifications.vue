<script setup lang="ts">
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import { useNotificationMutes } from '@/composables/useNotificationMutes'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useRuntimesStore } from '@/stores/runtimes'
import { displayPath } from '@shared/runtime-identity'
import { t } from '@/i18n'

const runtimes = useRuntimesStore()
const { projects } = useProjectsQuery()
const { mutes, setMuted } = useNotificationMutes()

const rows = computed(() => [
  ...mutes.value.runtimes.map((id) => ({ kind: 'runtimes' as const, target: id, name: runtimes.labelOf(id), detail: null })),
  ...mutes.value.projects.map((path) => ({
    kind: 'projects' as const,
    target: path,
    // A mute outlives its project, so it can still be found and undone here.
    name: projects.value.find((project) => project.path === path)?.name ?? displayPath(path).split(/[\\/]/).at(-1)!,
    detail: [displayPath(path), runtimes.machineOf(path)].filter(Boolean).join(' · '),
  })),
])
</script>

<template>
  <div class="px-4 py-3" data-testid="muted-notifications">
    <p class="text-sm font-medium" :data-setting-key="'settings.general.muted'">{{ t('settings.general.muted') }}</p>
    <p class="mt-0.5 text-xs text-muted-foreground">{{ t('settings.general.mutedHint') }}</p>
    <ul v-if="rows.length" class="mt-2 space-y-1">
      <li v-for="row in rows" :key="row.target" class="flex items-center gap-3">
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm">{{ row.name }}</span>
          <span v-if="row.detail" class="block truncate text-xs text-muted-foreground" :title="row.detail">{{ row.detail }}</span>
        </span>
        <Button size="sm" variant="outline" :aria-label="t('settings.general.unmuteItem', { name: row.name })" @click="setMuted(row.kind, row.target, false)">{{ t('settings.general.unmute') }}</Button>
      </li>
    </ul>
  </div>
</template>
