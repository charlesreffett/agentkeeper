<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '@/i18n'
import { ServerIcon } from '@/components/icons/app-icons'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { displayPath, runtimeRef } from '@shared/runtime-identity'
import { useRemoteFolderRequest } from '@/composables/useFolderChooser'

const request = useRemoteFolderRequest()
const value = ref('')
const error = ref<string | null>(null)
const checking = ref(false)

const titles = {
  project: () => t('shell.projects.remoteFolder.titleProject'),
  parent: () => t('shell.projects.remoteFolder.titleParent'),
  source: () => t('shell.projects.remoteFolder.titleSource'),
} as const
const title = computed(() => (request.value ? titles[request.value.purpose]() : ''))

watch(request, (next) => {
  value.value = displayPath(next?.initial)
  error.value = null
  checking.value = false
})

function close() {
  request.value?.resolve(null)
}

async function submit() {
  const current = request.value
  if (!current || checking.value) return
  checking.value = true
  error.value = null
  try {
    const check = await window.agentkeeper.projects.checkFolder(runtimeRef(current.runtimeId, value.value))
    if (request.value !== current) return
    if (check.ok) current.resolve(check.path)
    else error.value = check.error
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    checking.value = false
  }
}
</script>

<template>
  <Dialog :open="request !== null" @update:open="(open) => { if (!open) close() }">
    <DialogContent class="w-[520px]" overlay-class="z-[60]">
      <div class="grid gap-4" data-testid="remote-folder-dialog">
      <DialogHeader>
        <DialogTitle>{{ title }}</DialogTitle>
        <DialogDescription class="flex items-center gap-1.5">
          <ServerIcon class="size-3.5 shrink-0" />
          <span>{{ t('shell.projects.remoteFolder.description', { label: request?.runtimeLabel ?? '' }) }}</span>
        </DialogDescription>
      </DialogHeader>
      <form class="space-y-2 py-1" @submit.prevent="submit">
        <label for="remote-folder-path" class="text-sm font-medium">{{ t('shell.projects.remoteFolder.label', { label: request?.runtimeLabel ?? '' }) }}</label>
        <Input
          id="remote-folder-path"
          v-model="value"
          data-testid="remote-folder-path"
          class="font-mono"
          spellcheck="false"
          autocomplete="off"
          autofocus
          :placeholder="t('shell.projects.remoteFolder.placeholder')"
          :aria-invalid="error ? 'true' : undefined"
          aria-describedby="remote-folder-hint"
          @input="error = null"
        />
        <p v-if="error" class="text-xs text-destructive" role="alert" data-testid="remote-folder-error">{{ error }}</p>
        <p v-else id="remote-folder-hint" class="text-xs text-muted-foreground">{{ t('shell.projects.remoteFolder.hint') }}</p>
        <DialogFooter class="pt-2">
          <Button type="button" variant="outline" @click="close">{{ t('shell.projects.remoteFolder.cancel') }}</Button>
          <Button type="submit" data-testid="remote-folder-confirm" :disabled="!value.trim() || checking">
            {{ checking ? t('shell.projects.remoteFolder.checking') : t('shell.projects.remoteFolder.confirm') }}
          </Button>
        </DialogFooter>
      </form>
      </div>
    </DialogContent>
  </Dialog>
</template>
