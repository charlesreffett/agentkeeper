<script setup lang="ts">
import { displayPath, rawOf } from '@shared/runtime-identity'
import { ref, watch } from 'vue'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTaskCleanup } from '@/composables/useTaskCleanup'
import { t } from '@/i18n'

const cleanup = useTaskCleanup()
const handoff = ref({ changes: '', checks: '', unresolvedDecisions: '', nextAction: '' })
const pushTags = ref(false)
const forcePaths = ref<string[]>([])

watch(cleanup.plan, () => {
  handoff.value = { changes: '', checks: '', unresolvedDecisions: '', nextAction: '' }
  forcePaths.value = []
  pushTags.value = false
})

function toggleForce(path: string) {
  forcePaths.value = forcePaths.value.includes(path) ? forcePaths.value.filter(p => p !== path) : [...forcePaths.value, path]
}
</script>

<template>
  <Dialog :open="cleanup.open.value" @update:open="(value) => { cleanup.open.value = value }">
    <DialogContent class="w-[720px] max-w-[92vw] max-h-[85vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{{ t('projectActions.cleanup.title') }}</DialogTitle>
        <DialogDescription>{{ t('projectActions.cleanup.description') }}</DialogDescription>
      </DialogHeader>
      <p v-if="cleanup.loading.value && !cleanup.plan.value" class="text-sm">{{ t('projectActions.cleanup.loading') }}</p>
      <template v-if="cleanup.plan.value">
        <p class="text-sm">{{ t('projectActions.cleanupEvidence.separation') }}</p>
        <section class="space-y-2 text-sm">
          <h3 class="font-semibold">{{ t('projectActions.cleanupEvidence.handoff') }}</h3>
          <label v-for="field in (['changes', 'checks', 'unresolvedDecisions', 'nextAction'] as const)" :key="field" class="block">
            {{ t(`projectActions.cleanupEvidence.${field}`) }}
            <textarea v-model="handoff[field]" class="block w-full rounded border p-2" />
          </label>
        </section>
        <section v-if="cleanup.plan.value.evidence" class="space-y-2 text-sm">
          <h3 class="font-semibold">{{ t('projectActions.cleanupEvidence.feedback') }}</h3>
          <p v-for="note in cleanup.plan.value.evidence.feedback.filter(n => !['addressed', 'resolved'].includes(n.status ?? ''))" :key="note.id">{{ note.status }} · {{ note.file }} · {{ note.body || note.id }}</p>
          <h3 class="font-semibold">{{ t('projectActions.cleanupEvidence.workers') }}</h3>
          <p v-for="worker in cleanup.plan.value.evidence.workers.filter(w => ['pending', 'suppressed'].includes(w.delivery))" :key="worker.id">{{ rawOf(worker.workerSessionId) }} · {{ worker.status }} · {{ worker.delivery }} · {{ worker.result }}</p>
          <h3 class="font-semibold">{{ t('projectActions.cleanupEvidence.artifacts') }}</h3>
          <div v-for="artifact in cleanup.plan.value.evidence.artifacts" :key="artifact.path">
            <p class="break-all">{{ displayPath(artifact.path) }}</p>
            <p v-if="artifact.error" role="alert" class="text-destructive">{{ artifact.error }}</p>
            <p>{{ t('projectActions.cleanupEvidence.inventory', { count: artifact.fileCount ?? artifact.files.length, shown: artifact.files.length }) }}</p>
            <p v-for="item in [...artifact.turnRefs, ...artifact.files]" :key="item" class="break-all text-muted-foreground">{{ item }}</p>
          </div>
        </section>
        <section v-if="cleanup.plan.value.sessions.length" class="space-y-1 text-sm">
          <h3 class="font-semibold">{{ t('projectActions.cleanup.sessions') }}</h3>
          <p v-for="session in cleanup.plan.value.sessions" :key="session.localId">{{ session.title || session.localId }} · {{ session.agents.length }} {{ t('projectActions.cleanup.agents') }}</p>
        </section>
        <section class="space-y-2 text-sm">
          <h3 class="font-semibold">{{ t('projectActions.cleanup.worktrees') }}</h3>
          <p v-if="!cleanup.plan.value.worktrees.length" class="text-muted-foreground">{{ t('projectActions.cleanup.noWorktrees') }}</p>
          <div v-for="wt in cleanup.plan.value.worktrees" :key="wt.path" class="rounded border p-3 space-y-1">
            <p class="font-medium break-all">{{ displayPath(wt.path) }}</p>
            <p>{{ wt.branch || 'HEAD' }} · {{ wt.safe ? t('projectActions.cleanup.safe') : t('projectActions.cleanup.kept') }}</p>
            <p v-if="wt.archiveTag" class="text-muted-foreground">{{ t('projectActions.cleanup.archiveTag', { tag: wt.archiveTag }) }}</p>
            <ul v-if="wt.reasons.length" class="list-disc pl-5 text-destructive">
              <li v-for="(reason, index) in wt.reasons" :key="index">{{ reason.code }}{{ 'detail' in reason && reason.detail ? `: ${reason.detail}` : '' }}</li>
            </ul>
            <label v-if="wt.reasons.length && wt.reasons.every(r => r.code === 'untracked-files' || r.code === 'uncommitted-changes')" class="flex gap-2 items-center text-destructive">
              <input type="checkbox" :checked="forcePaths.includes(wt.path)" @change="toggleForce(wt.path)">
              {{ t('projectActions.cleanup.force') }}
            </label>
          </div>
        </section>
        <label class="flex items-center gap-2 text-sm"><input v-model="pushTags" type="checkbox">{{ t('projectActions.cleanup.pushTags') }}</label>
        <p v-if="cleanup.progress.value" class="text-xs text-muted-foreground">{{ cleanup.progress.value.step }}: {{ cleanup.progress.value.state }}</p>
        <p v-if="cleanup.report.value" class="text-sm">{{ t('projectActions.cleanup.finished', { count: cleanup.report.value.worktrees.filter(w => w.outcome === 'removed').length }) }}</p>
      </template>
      <p v-if="cleanup.error.value" role="alert" class="text-sm text-destructive">{{ cleanup.error.value }}</p>
      <DialogFooter>
        <button class="rounded border px-3 py-1.5 text-sm" @click="cleanup.open.value = false">{{ t('projectActions.cleanup.close') }}</button>
        <button v-if="cleanup.plan.value && !cleanup.report.value" class="rounded bg-primary text-primary-foreground px-3 py-1.5 text-sm disabled:opacity-50" :disabled="cleanup.loading.value" @click="void cleanup.execute({ handoff, forcePaths, pushArchiveTags: pushTags })">{{ t('projectActions.cleanup.confirm') }}</button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
