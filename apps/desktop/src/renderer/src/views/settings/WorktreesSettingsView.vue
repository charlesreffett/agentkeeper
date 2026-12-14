<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useSettingsQuery } from '@/composables/useSettingsQuery'
import { useTaskCleanup } from '@/composables/useTaskCleanup'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import { isGeneralProject, type ManagedWorktree, type TaskCleanupTriggerMode } from '@shared/ipc-contract'
import { t } from '@/i18n'

const { projects } = useProjectsQuery()
const realProjects = computed(() => projects.value.filter(p => !isGeneralProject(p.path)))
const projectPath = ref<string | null>(null)
const worktrees = ref<ManagedWorktree[]>([])
const loading = ref(false)
const cleanup = useTaskCleanup()
const { settings, saveSettings } = useSettingsQuery()

watch(realProjects, (list) => {
  if (!projectPath.value || !list.some(p => p.path === projectPath.value)) projectPath.value = list[0]?.path ?? null
}, { immediate: true })
watch(projectPath, async (path) => {
  if (!path) { worktrees.value = []; return }
  loading.value = true
  try { worktrees.value = await window.agentkeeper.taskCleanup.worktrees(path) }
  finally { loading.value = false }
}, { immediate: true })

const safePaths = computed(() => worktrees.value.filter(w => w.safe && w.exists).map(w => w.path))
function cleanupSafe() {
  if (projectPath.value && safePaths.value.length) void cleanup.preview({ kind: 'worktrees', projectPath: projectPath.value, paths: safePaths.value })
}
function setTrigger(event: Event) {
  const value = (event.target as HTMLSelectElement).value as TaskCleanupTriggerMode
  void saveSettings({ taskCleanupTrigger: value })
}
</script>

<template>
  <SettingsPage :title="t('projectActions.cleanup.settingsTitle')" :description="t('projectActions.cleanup.settingsDescription')">
    <div class="space-y-4">
      <label class="flex items-center justify-between gap-4 text-sm">
        {{ t('projectActions.cleanup.trigger') }}
        <select class="rounded border bg-background px-2 py-1" :value="settings?.taskCleanupTrigger ?? 'ask'" @change="setTrigger">
          <option value="ask">{{ t('projectActions.cleanup.triggerAsk') }}</option>
          <option value="automatic">{{ t('projectActions.cleanup.triggerAutomatic') }}</option>
          <option value="off">{{ t('projectActions.cleanup.triggerOff') }}</option>
        </select>
      </label>
      <div class="flex gap-2 items-center">
        <select v-model="projectPath" class="rounded border bg-background px-2 py-1 text-sm">
          <option v-for="project in realProjects" :key="project.path" :value="project.path">{{ project.name }}</option>
        </select>
        <button class="rounded border px-3 py-1 text-sm disabled:opacity-50" :disabled="!safePaths.length" @click="cleanupSafe">{{ t('projectActions.cleanup.bulk') }}</button>
      </div>
      <p v-if="loading" class="text-sm text-muted-foreground">{{ t('projectActions.cleanup.loading') }}</p>
      <p v-else-if="!worktrees.length" class="text-sm text-muted-foreground">{{ t('projectActions.cleanup.noWorktrees') }}</p>
      <div v-for="wt in worktrees" :key="wt.path" class="rounded border p-3 text-sm space-y-1">
        <div class="flex items-center gap-2"><strong>{{ wt.branch || 'HEAD' }}</strong><span v-if="wt.stale" class="rounded bg-warning/15 px-1.5 text-warning">{{ t('projectActions.cleanup.stale') }}</span></div>
        <p class="break-all text-xs text-muted-foreground">{{ wt.path }}</p>
        <p>{{ t('projectActions.cleanup.owner') }}: {{ wt.ownerTitle || wt.createdBySession || '—' }} · {{ t('projectActions.cleanup.status') }}: {{ wt.status || 'foreign' }}</p>
        <p v-if="wt.archiveTag">{{ t('projectActions.cleanup.archiveTag', { tag: wt.archiveTag }) }}</p>
        <p>{{ t('projectActions.cleanup.age') }}: {{ wt.createdAt ? t('projectActions.cleanup.ageDays', { count: Math.floor((Date.now() - wt.createdAt) / 86400000) }) : '—' }}</p>
        <p v-if="wt.reasons.length" class="text-destructive">{{ wt.reasons.map(r => r.code).join(', ') }}</p>
      </div>
    </div>
  </SettingsPage>
</template>
