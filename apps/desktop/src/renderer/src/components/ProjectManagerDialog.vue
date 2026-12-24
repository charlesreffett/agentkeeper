<script setup lang="ts">
import { t } from '@/i18n'
import { computed, ref, watch } from 'vue'
import { FolderPlus, FolderOpen, Pencil, X } from '@/components/icons/app-icons'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useRuntimeConnection } from '@/composables/useRuntimeConnection'
import { projectColor } from '@/lib/projectColor'
import type { RecentProject } from '@shared/ipc-contract'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean] }>()

const { projects, add, remove, rename, create, isCreating, pickAndAdd } = useProjectsQuery()

const error = ref<string | null>(null)

// A remote runtime's folders are not on this machine, so the folder picker cannot reach them.
const { info: runtimeInfo, isRemote } = useRuntimeConnection()
const remotePath = ref('')

async function addRemotePath() {
  const value = remotePath.value.trim()
  if (!value) return
  error.value = null
  try {
    await add(value)
    remotePath.value = ''
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  }
}

const renaming = ref<RecentProject | null>(null)
const renameValue = ref('')

const newName = ref('')
const newParentDir = ref('')

const dirName = computed(() =>
  newName.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
)
const canCreate = computed(() => !!dirName.value && !!newParentDir.value)

watch(
  () => props.open,
  (val) => {
    if (val) {
      error.value = null
      renaming.value = null
      newName.value = ''
      newParentDir.value = ''
    }
  },
)

async function handleOpen() {
  await pickAndAdd()
}

async function browseParent() {
  const picked = await window.agentkeeper.projects.pickFolder()
  if (picked) newParentDir.value = picked
}

async function handleCreate() {
  if (!canCreate.value) return
  error.value = null
  try {
    await create({ name: newName.value.trim(), parentDir: newParentDir.value, dirName: dirName.value })
    newName.value = ''
    newParentDir.value = ''
  } catch (e) {
    error.value = e instanceof Error ? e.message : t('shell.projects.createFailed')
  }
}

function startRename(project: RecentProject) {
  renaming.value = project
  renameValue.value = project.name
}

async function confirmRename() {
  if (!renaming.value || !renameValue.value.trim()) return
  error.value = null
  try {
    await rename({ oldPath: renaming.value.path, newName: renameValue.value.trim(), renameDir: false })
  } catch (e) {
    error.value = e instanceof Error ? e.message : t('shell.projects.renameFailed')
  }
  renaming.value = null
}

async function removeProject(project: RecentProject) {
  // eslint-disable-next-line no-alert
  if (!confirm(t('shell.projects.confirmRemove', { name: project.name }))) return
  await remove(project.path)
}
</script>

<template>
  <Dialog :open="props.open" @update:open="emit('update:open', $event)">
    <DialogContent class="w-[480px]">
      <DialogHeader>
        <DialogTitle>{{ t('shell.projects.title') }}</DialogTitle>
      </DialogHeader>

      <div class="flex flex-col gap-4 py-1 max-h-[60vh]">
        <form v-if="isRemote" class="space-y-1.5" data-testid="remote-project-path" @submit.prevent="addRemotePath">
          <label for="remote-project-path" class="text-xs font-medium">{{ t('shell.projects.remotePath', { label: runtimeInfo?.label ?? '' }) }}</label>
          <div class="flex gap-2">
            <input id="remote-project-path" v-model="remotePath" type="text" spellcheck="false" autocomplete="off" :placeholder="t('shell.projects.remotePathPlaceholder')" class="flex-1 rounded-md border border-input bg-background px-3 py-1.5 font-mono text-sm focus:outline-none focus:border-ring" />
            <Button type="submit" size="sm" :disabled="!remotePath.trim()">{{ t('shell.projects.addRemotePath') }}</Button>
          </div>
          <p class="text-xs text-muted-foreground">{{ t('shell.projects.remotePathHint') }}</p>
        </form>
        <!-- Add / create actions -->
        <div v-if="!isRemote" class="flex gap-2">
          <Button variant="outline" size="sm" class="gap-1.5" @click="handleOpen">
            <FolderOpen class="size-3.5" />
            {{ t('shell.projects.openLocal') }}
          </Button>
          <Button variant="outline" size="sm" class="gap-1.5" @click="browseParent">
            <FolderPlus class="size-3.5" />
            {{ t('shell.projects.new') }}
          </Button>
        </div>

        <!-- Create form -->
        <div
          v-if="newParentDir || newName"
          class="rounded-md border border-border bg-muted/20 p-3 space-y-2"
        >
          <div class="flex flex-col gap-1.5">
            <label class="text-xs font-medium">{{ t('shell.projects.name') }}</label>
            <input
              v-model="newName"
              type="text"
              :placeholder="t('shell.projects.namePlaceholder')"
              class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:border-ring"
            />
            <span v-if="dirName" class="text-xs text-muted-foreground">{{ t('shell.projects.folder', { folder: dirName }) }}</span>
          </div>
          <div class="flex flex-col gap-1.5">
            <label class="text-xs font-medium">{{ t('shell.projects.parentFolder') }}</label>
            <div class="flex gap-2">
              <input
                :value="newParentDir"
                type="text"
                readonly
                :placeholder="t('shell.projects.chooseFolder')"
                class="flex-1 rounded-md border border-input bg-muted px-3 py-1.5 text-sm text-muted-foreground cursor-default focus:outline-none"
              />
              <Button variant="outline" size="sm" class="shrink-0" @click="browseParent">{{ t('shell.projects.browse') }}</Button>
            </div>
          </div>
          <p v-if="newParentDir && dirName" class="text-xs text-muted-foreground break-all">
            {{ newParentDir }}/{{ dirName }}
          </p>
          <Button size="sm" :disabled="!canCreate || isCreating" @click="handleCreate">
            {{ isCreating ? t('shell.projects.creating') : t('shell.projects.create') }}
          </Button>
        </div>

        <!-- Project list -->
        <div class="flex-1 min-h-0 overflow-y-auto rounded-md border border-border divide-y divide-border/50">
          <div v-if="projects.length === 0" class="p-4 text-sm text-muted-foreground">
            {{ t('shell.projects.empty') }}
          </div>
          <div
            v-for="project in projects"
            :key="project.path"
            class="flex items-center gap-2 px-3 py-2"
          >
            <span
              class="size-2 rounded-full shrink-0"
              :style="{ backgroundColor: projectColor(project.name) }"
            />
            <div class="flex-1 min-w-0">
              <div class="text-sm font-medium truncate">{{ project.name }}</div>
              <div class="text-[10px] text-muted-foreground font-mono truncate">
                {{ project.path }}
              </div>
            </div>
            <template v-if="renaming?.path === project.path">
              <input
                v-model="renameValue"
                type="text"
                class="w-32 rounded-md border border-input bg-background px-2 py-1 text-sm focus:outline-none focus:border-ring"
                @keydown.enter="confirmRename"
                @keydown.escape="renaming = null"
              />
              <Button size="sm" @click="confirmRename">{{ t('common.action.save') }}</Button>
              <Button size="sm" variant="ghost" @click="renaming = null">{{ t('common.action.cancel') }}</Button>
            </template>
            <template v-else>
              <button
                class="size-6 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                :title="t('shell.projects.rename')"
                @click="startRename(project)"
              >
                <Pencil class="size-3.5" />
              </button>
              <button
                class="size-6 flex items-center justify-center rounded text-muted-foreground hover:text-destructive hover:bg-muted transition-colors"
                :title="t('shell.projects.remove')"
                @click="removeProject(project)"
              >
                <X class="size-3.5" />
              </button>
            </template>
          </div>
        </div>

        <p v-if="error" class="text-xs text-destructive">{{ error }}</p>
      </div>
    </DialogContent>
  </Dialog>
</template>
