<script setup lang="ts">
import { ref } from 'vue'
import CloneForm from '@/components/project/CloneForm.vue'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { t } from '@/i18n'
import { useRuntimesStore } from '@/stores/runtimes'
import type { RuntimeId } from '@shared/runtime-identity'

/** Null while closed. */
const runtimeId = defineModel<RuntimeId | null>('runtimeId', { required: true })
const emit = defineEmits<{ cloned: [path: string] }>()
const runtimes = useRuntimesStore()
const form = ref<InstanceType<typeof CloneForm> | null>(null)

function close() {
  if (form.value?.canClose() ?? true) runtimeId.value = null
}

function done(path: string) {
  runtimeId.value = null
  emit('cloned', path)
}
</script>

<template>
  <Dialog :open="runtimeId !== null" @update:open="(open: boolean) => { if (!open) close() }">
    <DialogContent v-if="runtimeId !== null" class="max-w-lg">
      <div class="grid min-w-0 gap-4" data-testid="clone-project">
        <DialogHeader>
          <DialogTitle>{{ t('shell.projects.clone') }}</DialogTitle>
          <DialogDescription>{{ runtimes.several ? t('shell.projects.cloneHintOn', { runtime: runtimes.labelOf(runtimeId) }) : t('shell.projects.cloneHint') }}</DialogDescription>
        </DialogHeader>
        <CloneForm :key="runtimeId" ref="form" :runtime-id="runtimeId" @cloned="done" />
      </div>
    </DialogContent>
  </Dialog>
</template>
