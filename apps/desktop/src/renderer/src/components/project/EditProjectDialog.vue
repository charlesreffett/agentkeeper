<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '@/i18n'
import { Folder, FolderOpen } from '@/components/icons/app-icons'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { chooseFolder as chooseRuntimeFolder } from '@/composables/useFolderChooser'
import type { RecentProject } from '@shared/ipc-contract'
import { displayPath, runtimeOf } from '@shared/runtime-identity'

const props = defineProps<{ open: boolean; project: RecentProject | null }>()
const emit = defineEmits<{ 'update:open': [value: boolean]; saved: [project: RecentProject] }>()
const { update, isUpdating } = useProjectsQuery()

const name = ref('')
const sourcePath = ref('')
const error = ref<string | null>(null)
const canSave = computed(() => Boolean(name.value.trim() && sourcePath.value && props.project))

watch(() => [props.open, props.project] as const, ([open, project]) => {
  if (!open || !project) return
  name.value = project.name
  sourcePath.value = project.path
  error.value = null
}, { immediate: true })

async function chooseFolder() {
  if (!props.project) return
  const picked = await chooseRuntimeFolder(runtimeOf(props.project.path), 'source', sourcePath.value)
  if (picked) sourcePath.value = picked
}

async function save() {
  if (!props.project || !canSave.value || isUpdating.value) return
  error.value = null
  try {
    const saved = await update({ oldPath: props.project.path, name: name.value.trim(), sourcePath: sourcePath.value })
    emit('saved', saved)
    emit('update:open', false)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : t('shell.projects.edit.updateFailed')
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="w-[520px]">
      <DialogHeader>
        <DialogTitle>{{ t('shell.projects.edit.title') }}</DialogTitle>
      </DialogHeader>

      <form class="space-y-5 py-2" @submit.prevent="save">
        <div class="space-y-2">
          <label for="edit-project-name" class="text-sm font-medium">{{ t('shell.projects.edit.name') }}</label>
          <div class="relative">
            <Folder class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="edit-project-name" v-model="name" class="pl-9" autofocus />
          </div>
          <p class="text-xs text-muted-foreground">{{ t('shell.projects.edit.nameHint') }}</p>
        </div>

        <div class="space-y-2">
          <label class="text-sm font-medium">{{ t('shell.projects.edit.sourceFolder') }}</label>
          <button type="button" class="flex w-full items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-left text-sm hover:bg-accent" @click="chooseFolder">
            <FolderOpen class="size-4 shrink-0 text-muted-foreground" />
            <span class="min-w-0 flex-1 truncate font-mono text-xs">{{ displayPath(sourcePath) }}</span>
            <span class="shrink-0 text-xs text-muted-foreground">{{ t('shell.projects.edit.choose') }}</span>
          </button>
          <p class="text-xs text-muted-foreground">{{ t('shell.projects.edit.sourceHint') }}</p>
          <p v-if="project && sourcePath !== project.path" class="text-xs text-muted-foreground">{{ t('shell.projects.edit.sourceMoves') }}</p>
        </div>

        <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
      </form>

      <DialogFooter>
        <Button variant="outline" :disabled="isUpdating" @click="emit('update:open', false)">{{ t('common.action.cancel') }}</Button>
        <Button :disabled="!canSave || isUpdating" @click="save">{{ isUpdating ? t('common.action.saving') : t('common.action.save') }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
