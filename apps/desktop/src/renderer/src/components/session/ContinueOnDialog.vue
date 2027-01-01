<script setup lang="ts">
import { computed, ref, toRaw, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { chooseFolder } from '@/composables/useFolderChooser'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { ipcErrorMessage } from '@/lib/ipcError'
import { openDraft, projectTarget } from '@/lib/newDraft'
import { stillHere } from '@/lib/stillHere'
import { useRuntimesStore } from '@/stores/runtimes'
import { cloneFolderName, cloneUrl, isCloneUrl, isSameRepository } from '@shared/repository-identity'
import { displayPath, runtimeOf, runtimeRef, type RuntimeId } from '@shared/runtime-identity'
import { looksSecret } from '@shared/secret-files'
import type { RecentProject, WorkspaceTransfer, WorktreeInfo } from '@shared/ipc-contract'
import { formatters, t } from '@/i18n'

interface Continuation {
  runtimeId: RuntimeId
  project: RecentProject
  cwd: string
  text: string
  /** The copy of the project on that runtime; null until there is one. */
  path: string | null
}

const router = useRouter()
const runtimes = useRuntimesStore()
const { projects, clone } = useProjectsQuery()

const target = ref<Continuation | null>(null)
const url = ref('')
const parent = ref('')
const snapshot = ref<WorkspaceTransfer | null>(null)
const chosen = ref(new Set<string>())
const prepared = ref<WorktreeInfo | null>(null)
const busy = ref<'clone' | 'preview' | 'send' | null>(null)
const error = ref('')

const label = computed(() => target.value ? runtimes.labelOf(target.value.runtimeId) : '')
const online = computed(() => !!target.value && !runtimes.isOffline(target.value.runtimeId))
const urlProblem = computed(() => {
  const value = url.value.trim()
  if (!value || !target.value) return ''
  if (!isCloneUrl(value) || !cloneFolderName(value)) return t('errors.ipc.invalidCloneUrl')
  return isSameRepository(value, target.value.project) ? '' : t('sessions.continuity.otherRepository')
})
const tooLarge = computed(() => snapshot.value?.newFiles.filter((file) => file.patch === undefined) ?? [])
const sendable = computed(() => snapshot.value?.newFiles.filter((file) => file.patch !== undefined) ?? [])

async function show(continuation: Continuation) {
  target.value = continuation
  url.value = cloneUrl(continuation.project) ?? ''
  parent.value = ''
  snapshot.value = null
  prepared.value = null
  error.value = ''
  if (continuation.path) return
  // Next to the projects that are already there, or in the home folder.
  const neighbor = projects.value.find(({ path }) => runtimeOf(path) === continuation.runtimeId)
  const listing = await window.agentkeeper.projects.browseFolders(continuation.runtimeId, displayPath(neighbor?.path), '').catch(() => null)
  if (target.value !== continuation && toRaw(target.value) !== continuation) return
  if (!parent.value && listing) parent.value = (neighbor && listing.parent) || (listing.ok ? listing.home : '')
}
defineExpose({ show })

function close() {
  if (!busy.value && !picking) target.value = null
}

async function run(kind: NonNullable<typeof busy.value>, action: (current: Continuation) => Promise<void>) {
  const current = target.value
  if (!current || busy.value) return
  busy.value = kind
  error.value = ''
  try { await action(current) } catch (reason) { error.value = ipcErrorMessage(reason) } finally { busy.value = null }
}

// Escape reaches every open dialog, and should close only the folder one.
let picking = false

async function browse() {
  if (!target.value) return
  picking = true
  const picked = await chooseFolder(target.value.runtimeId, 'parent', runtimeRef(target.value.runtimeId, parent.value))
  setTimeout(() => { picking = false })
  if (picked) parent.value = displayPath(picked)
}

const cloneProject = () => run('clone', async (current) => {
  current.path = (await clone({ url: url.value.trim(), parentDir: runtimeRef(current.runtimeId, parent.value.trim()) })).path
})

const preview = () => run('preview', async (current) => {
  const api = window.agentkeeper.worktrees
  const base = await api.commonBase(current.path!, await api.history(current.cwd))
  const exported = await api.exportWorkspace(current.cwd, base)
  snapshot.value = exported
  chosen.value = new Set(exported.newFiles.filter((file) => file.patch !== undefined && !looksSecret(file.path)).map((file) => file.path))
})

const send = () => run('send', async (current) => {
  const here = stillHere(router)
  if (snapshot.value && !prepared.value) {
    const plain = JSON.parse(JSON.stringify(snapshot.value)) as WorkspaceTransfer
    prepared.value = await window.agentkeeper.worktrees.restoreWorkspace(current.path!, { ...plain, newFiles: plain.newFiles.filter((file) => chosen.value.has(file.path)) })
  }
  const id = await openDraft(projectTarget(current.path!), { forkPrompt: current.text, ...(prepared.value ? { preparedWorktree: { ...toRaw(prepared.value) } } : {}) })
  target.value = null
  if (here()) await router.push('/sessions/' + id)
})

function toggle(path: string, on: boolean) {
  const next = new Set(chosen.value)
  if (on) next.add(path)
  else next.delete(path)
  chosen.value = next
}

const size = (bytes: number) => formatters.value.number(bytes / 1e6, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 })

watch(online, (now) => { if (!now && target.value && !busy.value) error.value = t('settings.runtime.scopeOffline', { label: label.value }) })
</script>

<template>
  <Dialog :open="!!target" @update:open="(open: boolean) => { if (!open) close() }">
    <DialogContent v-if="target" class="max-w-lg">
      <div class="grid min-w-0 gap-4" data-testid="continue-on">
        <DialogHeader>
          <DialogTitle>{{ t('sessions.continuity.continueOn', { runtime: label }) }}</DialogTitle>
          <DialogDescription>{{ target.path ? t('sessions.continuity.continueHint') : t('sessions.continuity.cloneHint', { project: target.project.name, runtime: label }) }}</DialogDescription>
        </DialogHeader>

        <form v-if="!target.path" class="space-y-3 text-sm" @submit.prevent="cloneProject">
          <label class="block space-y-1">
            <span class="text-xs font-medium">{{ t('sessions.continuity.cloneUrl') }}</span>
            <Input v-model="url" :disabled="!!busy" class="font-mono text-xs" spellcheck="false" autocapitalize="off" autocomplete="off" data-testid="clone-url" />
          </label>
          <p v-if="urlProblem" class="text-xs text-destructive" role="alert">{{ urlProblem }}</p>
          <div class="space-y-1">
            <label for="clone-parent" class="block text-xs font-medium">{{ t('sessions.continuity.cloneParent', { runtime: label }) }}</label>
            <div class="flex gap-2">
              <Input id="clone-parent" v-model="parent" :disabled="!!busy" class="font-mono text-xs" spellcheck="false" autocapitalize="off" autocomplete="off" data-testid="clone-parent" />
              <Button type="button" variant="outline" :disabled="!!busy || !online" @click="browse">{{ t('sessions.continuity.browse') }}</Button>
            </div>
          </div>
          <p class="text-xs text-muted-foreground">{{ t('sessions.continuity.cloneAccess', { runtime: label }) }}</p>
          <Button type="submit" data-testid="clone-start" :disabled="!!busy || !online || !url.trim() || !parent.trim() || !!urlProblem">
            {{ busy === 'clone' ? t('sessions.continuity.cloning') : t('sessions.continuity.clone') }}
          </Button>
        </form>

        <template v-else>
          <p class="break-all font-mono text-xs">{{ displayPath(target.path) }}</p>
          <Button v-if="!snapshot" variant="outline" :disabled="!!busy || !online" data-testid="continue-preview" @click="preview">{{ t('sessions.continuity.previewWorkspace') }}</Button>
          <div v-else class="space-y-2 rounded-md border p-3 text-xs" data-testid="continue-snapshot">
            <p>{{ t('sessions.continuity.transferSummary', { commits: snapshot.commits, files: snapshot.files.length }) }}</p>
            <p class="font-mono">{{ snapshot.head.slice(0, 12) }}</p>
            <ul v-if="snapshot.files.length" class="max-h-24 overflow-y-auto font-mono"><li v-for="file in snapshot.files" :key="file" class="break-all">{{ file }}</li></ul>
            <fieldset v-if="sendable.length" :disabled="!!busy || !!prepared" class="space-y-1">
              <legend class="font-medium">{{ t('sessions.continuity.newFiles', { chosen: chosen.size, total: sendable.length }) }}</legend>
              <ul class="max-h-32 overflow-y-auto font-mono" data-testid="continue-new-files">
                <li v-for="file in sendable" :key="file.path">
                  <label class="flex items-start gap-2 py-0.5">
                    <input type="checkbox" class="mt-0.5" :checked="chosen.has(file.path)" @change="toggle(file.path, ($event.target as HTMLInputElement).checked)" />
                    <span class="min-w-0 break-all">{{ file.path }} <span v-if="looksSecret(file.path)" class="font-sans text-amber-700 dark:text-amber-400">{{ t('sessions.continuity.maySecret') }}</span></span>
                  </label>
                </li>
              </ul>
            </fieldset>
            <div v-if="tooLarge.length">
              <p>{{ t('sessions.continuity.tooLarge') }}</p>
              <ul class="max-h-24 overflow-y-auto font-mono text-muted-foreground"><li v-for="file in tooLarge" :key="file.path" class="break-all">{{ file.path }} ({{ size(file.size) }})</li></ul>
            </div>
            <button v-if="!prepared" type="button" :disabled="!!busy" class="underline" @click="snapshot = null">{{ t('sessions.continuity.messagesOnly') }}</button>
          </div>
          <textarea v-model="target.text" :disabled="!!busy" rows="9" class="w-full rounded-md border bg-background p-2 text-sm" :aria-label="t('sessions.continuity.fork')" />
          <Button data-testid="continue-open" :disabled="!!busy || !online || !target.text.trim()" @click="send">{{ t('sessions.continuity.openDraft') }}</Button>
        </template>
        <p v-if="error" class="whitespace-pre-line break-words text-xs text-destructive" role="alert" data-testid="continue-error">{{ error }}</p>
      </div>
    </DialogContent>
  </Dialog>
</template>
