<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useSessionStore } from '@/stores/sessions'
import { stillHere } from '@/lib/stillHere'
import { displayPath, runtimeRef, scopeRef, type RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

const props = defineProps<{ runtimeId: RuntimeId; projectPath: string | null; harness?: string }>()
const open = ref(false)
const busy = ref(false)
const error = ref('')
const harnessId = ref('claude-code')
const nativeId = ref('')
const router = useRouter()
const sessions = useSessionStore()
function show() {
  nativeId.value = ''
  harnessId.value = props.harness === 'codex' ? 'codex' : 'claude-code'
  error.value = ''
  open.value = true
}
defineExpose({ show })

async function resume() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  const here = stillHere(router)
  const id = runtimeRef(props.runtimeId, crypto.randomUUID())
  try {
    await window.agentkeeper.sessions.reopen(id, {
      sdkSessionId: runtimeRef(props.runtimeId, nativeId.value.trim()), harnessId: harnessId.value,
      projectPath: props.projectPath ?? scopeRef(props.runtimeId, null), native: true,
    })
    const session = await window.agentkeeper.sessions.getByLocalId(id)
    if (!session) throw new Error(t('sessions.continuity.missing'))
    sessions.openPersisted(session)
    open.value = false
    if (here()) await router.push('/sessions/' + id)
  } catch (e) {
    error.value = String(e)
  } finally { busy.value = false }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{{ t('sessions.continuity.chat') }}</DialogTitle>
        <DialogDescription>{{ t('sessions.continuity.importHint') }}</DialogDescription>
      </DialogHeader>
      <form class="flex flex-col gap-3" @submit.prevent="resume">
        <span class="break-all text-xs text-muted-foreground">{{ displayPath(projectPath) }}</span>
        <select v-model="harnessId" :aria-label="t('usage.dashboard.harness')" class="rounded border bg-background p-2">
          <option value="claude-code">Claude Code</option>
          <option value="codex">Codex</option>
        </select>
        <label class="text-sm">{{ t('sessions.continuity.id') }}
          <input v-model="nativeId" required class="mt-1 w-full rounded border bg-background p-2 font-mono">
        </label>
        <p v-if="error" role="alert" class="break-words text-sm text-destructive">{{ error }}</p>
        <Button :disabled="busy || !nativeId.trim()" type="submit">{{ t('sessions.continuity.chat') }}</Button>
      </form>
    </DialogContent>
  </Dialog>
</template>
