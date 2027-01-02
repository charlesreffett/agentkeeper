<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { chooseFolder } from '@/composables/useFolderChooser'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { t } from '@/i18n'
import { ipcErrorMessage } from '@/lib/ipcError'
import { useRuntimesStore } from '@/stores/runtimes'
import { cloneFolderName, isCloneUrl, isSameRepository } from '@shared/repository-identity'
import { displayPath, LOCAL_RUNTIME_ID, runtimeOf, runtimeRef, type RuntimeId } from '@shared/runtime-identity'
import type { RecentProject } from '@shared/ipc-contract'

/** Give it a `key` when the runtime can change: what is typed belongs to one machine. */
const props = defineProps<{
  runtimeId: RuntimeId
  initialUrl?: string
  /** Only another copy of this project is accepted. */
  copyOf?: RecentProject
}>()
const emit = defineEmits<{ cloned: [path: string] }>()

const runtimes = useRuntimesStore()
const { projects, clone } = useProjectsQuery()
const url = ref(props.initialUrl ?? '')
const parent = ref('')
const busy = ref(false)
const error = ref('')

const label = computed(() => runtimes.labelOf(props.runtimeId))
const online = computed(() => !runtimes.isOffline(props.runtimeId))
const folder = computed(() => cloneFolderName(url.value))
const problem = computed(() => {
  const value = url.value.trim()
  if (!value) return ''
  if (!isCloneUrl(value) || !folder.value) return t('errors.ipc.invalidCloneUrl')
  return !props.copyOf || isSameRepository(value, props.copyOf) ? '' : t('sessions.continuity.otherRepository')
})

let gone = false
onUnmounted(() => { gone = true })

async function suggestParent() {
  // Next to the projects that are already there, or in the home folder.
  const neighbor = projects.value.find(({ path }) => runtimeOf(path) === props.runtimeId)
  const listing = await window.agentkeeper.projects.browseFolders(props.runtimeId, displayPath(neighbor?.path), '').catch(() => null)
  if (!parent.value && listing) parent.value = (neighbor && listing.parent) || (listing.ok ? listing.home : '')
}
void suggestParent()

// Escape reaches every open dialog, and should close only the folder one.
let picking = false

async function browse() {
  picking = true
  const picked = await chooseFolder(props.runtimeId, 'parent', runtimeRef(props.runtimeId, parent.value))
  setTimeout(() => { picking = false })
  if (picked) parent.value = displayPath(picked)
}

async function start() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const { path } = await clone({ url: url.value.trim(), parentDir: runtimeRef(props.runtimeId, parent.value.trim()) })
    if (!gone) emit('cloned', path)
  } catch (reason) {
    error.value = ipcErrorMessage(reason)
  } finally {
    busy.value = false
  }
}

defineExpose({ busy, canClose: () => !busy.value && !picking })
</script>

<template>
  <form class="space-y-3 text-sm" data-testid="clone-form" @submit.prevent="start">
    <label class="block space-y-1">
      <span class="text-xs font-medium">{{ t('sessions.continuity.cloneUrl') }}</span>
      <!-- i18n-ignore: example address -->
      <Input v-model="url" :disabled="busy" class="font-mono text-xs" placeholder="git@github.com:owner/repository.git" spellcheck="false" autocapitalize="off" autocomplete="off" data-testid="clone-url" />
    </label>
    <p v-if="problem" class="text-xs text-destructive" role="alert">{{ problem }}</p>
    <div class="space-y-1">
      <label for="clone-parent" class="block text-xs font-medium">{{ runtimeId === LOCAL_RUNTIME_ID ? t('shell.projects.parentFolder') : t('sessions.continuity.cloneParent', { runtime: label }) }}</label>
      <div class="flex gap-2">
        <Input id="clone-parent" v-model="parent" :disabled="busy" class="font-mono text-xs" spellcheck="false" autocapitalize="off" autocomplete="off" data-testid="clone-parent" />
        <Button type="button" variant="outline" :disabled="busy || !online" @click="browse">{{ t('sessions.continuity.browse') }}</Button>
      </div>
      <p v-if="folder && !problem && parent.trim()" class="break-all font-mono text-xs text-muted-foreground" data-testid="clone-destination">{{ parent.trim().replace(/\/+$/, '') }}/{{ folder }}</p>
    </div>
    <p class="text-xs text-muted-foreground">{{ t('sessions.continuity.cloneAccess', { runtime: label }) }}</p>
    <Button type="submit" data-testid="clone-start" :disabled="busy || !online || !url.trim() || !parent.trim() || !!problem">
      {{ busy ? t('sessions.continuity.cloning') : t('sessions.continuity.clone') }}
    </Button>
    <p v-if="error" class="whitespace-pre-line break-words text-xs text-destructive" role="alert" data-testid="clone-error">{{ error }}</p>
  </form>
</template>
