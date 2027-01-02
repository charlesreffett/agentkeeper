<script setup lang="ts">
import { computed, ref, toRaw, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import CloneForm from '@/components/project/CloneForm.vue'
import { ipcErrorMessage } from '@/lib/ipcError'
import { openDraft, projectTarget } from '@/lib/newDraft'
import { stillHere } from '@/lib/stillHere'
import { useRuntimesStore } from '@/stores/runtimes'
import { cloneUrl } from '@shared/repository-identity'
import { displayPath, type RuntimeId } from '@shared/runtime-identity'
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

const target = ref<Continuation | null>(null)
const cloning = ref<InstanceType<typeof CloneForm> | null>(null)
const snapshot = ref<WorkspaceTransfer | null>(null)
const chosen = ref(new Set<string>())
const prepared = ref<WorktreeInfo | null>(null)
const busy = ref<'preview' | 'send' | null>(null)
const error = ref('')

const label = computed(() => target.value ? runtimes.labelOf(target.value.runtimeId) : '')
const online = computed(() => !!target.value && !runtimes.isOffline(target.value.runtimeId))
const tooLarge = computed(() => snapshot.value?.newFiles.filter((file) => file.patch === undefined) ?? [])
const sendable = computed(() => snapshot.value?.newFiles.filter((file) => file.patch !== undefined) ?? [])

function show(continuation: Continuation) {
  target.value = continuation
  snapshot.value = null
  prepared.value = null
  error.value = ''
}
defineExpose({ show })

function close() {
  if (!busy.value && (cloning.value?.canClose() ?? true)) target.value = null
}

async function run(kind: NonNullable<typeof busy.value>, action: (current: Continuation) => Promise<void>) {
  const current = target.value
  if (!current || busy.value) return
  busy.value = kind
  error.value = ''
  try { await action(current) } catch (reason) { error.value = ipcErrorMessage(reason) } finally { busy.value = null }
}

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

        <CloneForm v-if="!target.path" ref="cloning" :runtime-id="target.runtimeId" :initial-url="cloneUrl(target.project)" :copy-of="target.project" @cloned="(path) => { target!.path = path }" />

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
