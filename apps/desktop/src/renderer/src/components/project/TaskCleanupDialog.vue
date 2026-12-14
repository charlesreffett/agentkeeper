<script setup lang="ts">
import { ref } from 'vue'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTaskCleanup } from '@/composables/useTaskCleanup'
import { t } from '@/i18n'

const cleanup = useTaskCleanup()
const pushTags = ref(false)
const forcePaths = ref<string[]>([])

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
      <p v-if="cleanup.error.value" class="text-sm text-destructive">{{ cleanup.error.value }}</p>
      <template v-if="cleanup.plan.value">
        <section v-if="cleanup.plan.value.sessions.length" class="space-y-1 text-sm">
          <h3 class="font-semibold">{{ t('projectActions.cleanup.sessions') }}</h3>
          <p v-for="session in cleanup.plan.value.sessions" :key="session.localId">{{ session.title || session.localId }} · {{ session.agents.length }} {{ t('projectActions.cleanup.agents') }}</p>
        </section>
        <section class="space-y-2 text-sm">
          <h3 class="font-semibold">{{ t('projectActions.cleanup.worktrees') }}</h3>
          <p v-if="!cleanup.plan.value.worktrees.length" class="text-muted-foreground">{{ t('projectActions.cleanup.noWorktrees') }}</p>
          <div v-for="wt in cleanup.plan.value.worktrees" :key="wt.path" class="rounded border p-3 space-y-1">
            <p class="font-medium break-all">{{ wt.path }}</p>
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
      <DialogFooter>
        <button class="rounded border px-3 py-1.5 text-sm" @click="cleanup.open.value = false">{{ t('projectActions.cleanup.close') }}</button>
        <button v-if="cleanup.plan.value && !cleanup.report.value" class="rounded bg-primary text-primary-foreground px-3 py-1.5 text-sm disabled:opacity-50" :disabled="cleanup.loading.value" @click="void cleanup.execute({ forcePaths, pushArchiveTags: pushTags })">{{ t('projectActions.cleanup.confirm') }}</button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
