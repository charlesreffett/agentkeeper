<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useSettingsQuery } from '@/composables/useSettingsQuery'
import { useTaskCleanup } from '@/composables/useTaskCleanup'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import { isGeneralProject, type CleanupRunSummary, type ManagedWorktree, type TaskCleanupTriggerMode } from '@shared/ipc-contract'
import { t, formatters } from '@/i18n'

const { projects } = useProjectsQuery()
const realProjects = computed(() => projects.value.filter(p => !isGeneralProject(p.path)))
const projectPath = ref<string | null>(null)
const worktrees = ref<ManagedWorktree[]>([])
const runs = ref<CleanupRunSummary[]>([])
onMounted(async () => { runs.value = await window.agentkeeper.taskCleanup.runs() })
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
      <section class="space-y-2 text-sm">
        <h3 class="font-semibold">{{ t('projectActions.cleanupEvidence.history') }}</h3>
        <details v-for="run in runs.filter(r => r.projectPath === projectPath)" :key="run.id" class="rounded border p-3">
          <summary>{{ formatters.date(run.startedAt, { dateStyle: 'medium', timeStyle: 'short' }) }} · {{ run.status }} · {{ t('projectActions.cleanupEvidence.cleanupOnly') }}</summary>
          <p>{{ t('projectActions.cleanupEvidence.acceptance') }}</p>
          <div v-for="wt in run.report?.worktrees" :key="wt.path" class="my-2">
            <p class="break-all">{{ wt.path }} · {{ wt.outcome }}<span v-if="wt.forced"> · {{ t('projectActions.cleanupEvidence.forceRemoved') }}</span></p>
            <p v-if="wt.reasons.length">{{ wt.reasons.map(r => r.code).join(', ') }}</p>
            <p v-if="wt.error" class="text-destructive">{{ wt.error }}</p>
          </div>
          <dl v-if="run.report?.handoff">
            <template v-for="(value, key) in run.report.handoff" :key="key"><dt class="font-semibold">{{ t(`projectActions.cleanupEvidence.${key}`) }}</dt><dd class="whitespace-pre-wrap">{{ value || t('projectActions.cleanupEvidence.notRecorded') }}</dd></template>
          </dl>
          <div v-for="note in run.report?.evidence?.feedback" :key="note.id" class="my-2">
            <p>{{ note.file }} · {{ note.status }} · {{ note.body }}</p>
            <pre class="whitespace-pre-wrap">{{ note.snippet }}</pre>
          </div>
          <p v-for="worker in run.report?.evidence?.workers" :key="worker.id">{{ worker.workerSessionId }} · {{ worker.status }} · {{ worker.delivery }}<span v-if="['pending', 'suppressed'].includes(worker.delivery)"> ({{ t('projectActions.cleanupEvidence.uncollected') }})</span> · {{ worker.result }}</p>
        </details>
      </section>
    </div>
  </SettingsPage>
</template>
