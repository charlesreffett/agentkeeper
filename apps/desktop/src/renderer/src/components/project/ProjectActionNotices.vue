<script setup lang="ts">
import { onBeforeUnmount } from 'vue'
import { toast } from 'vue-sonner'
import { t } from '@/i18n'
import type { ProjectActionNotice } from '@shared/ipc-contract'
import { requestTrustFor } from '@/composables/useProjectActions'
import ProjectTrustDialog from './ProjectTrustDialog.vue'

function folder(path: string | null): string {
  return path?.split(/[\\/]/).filter(Boolean).pop() ?? ''
}

function review(notice: ProjectActionNotice) {
  return { label: t('projectActions.notice.review'), onClick: () => { void requestTrustFor(notice.projectPath) } }
}

// One toast per worktree and event, updated in place as hooks progress.
function onNotice(notice: ProjectActionNotice) {
  const id = `project-actions:${notice.worktreePath ?? notice.projectPath}:${notice.event ?? notice.kind}`
  const where = folder(notice.worktreePath ?? notice.projectPath)
  switch (notice.kind) {
    case 'trust-required':
      toast.warning(t('projectActions.notice.trustRequired', { project: folder(notice.projectPath) }), { id, action: review(notice), duration: 15_000 })
      break
    case 'lifecycle-skipped':
      toast.warning(t('projectActions.notice.skipped', { event: notice.event ?? '', where }), {
        id,
        description: t('projectActions.notice.skippedDetail'),
        action: review(notice),
        duration: 20_000,
      })
      break
    case 'lifecycle-running':
      toast.loading(
        notice.event === 'worktree.removing'
          ? t('projectActions.notice.runningCleanup', { action: notice.actionId ?? '', where })
          : t('projectActions.notice.runningSetup', { action: notice.actionId ?? '', where }),
        { id },
      )
      break
    case 'lifecycle-failed':
      toast.dismiss(id)
      toast.error(t('projectActions.notice.failed', { action: notice.actionId ?? '', where }), {
        id: `${id}:failed:${notice.actionId ?? ''}`,
        description: notice.run?.outputTail.trim().split('\n').slice(-3).join('\n') || undefined,
        duration: 20_000,
      })
      break
    case 'lifecycle-done':
      if (notice.ok) toast.success(t('projectActions.notice.done', { where }), { id, duration: 4_000 })
      else toast.dismiss(id)
      break
  }
}

const off = window.agentkeeper.projectActions.onNotice(onNotice)
onBeforeUnmount(off)
</script>

<template>
  <ProjectTrustDialog />
</template>
