<script setup lang="ts">
import { ref, watch } from 'vue'
import type { EnvironmentDestroyPreview, EnvironmentInfo } from '@shared/environments'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useEnvironments } from '@/composables/useEnvironments'

const props = defineProps<{ environment: EnvironmentInfo | null; runtimeId: RuntimeId }>()
const emit = defineEmits<{ close: [] }>()
const { previewDestroy, destroy } = useEnvironments(() => props.runtimeId)

const preview = ref<EnvironmentDestroyPreview | null>(null)
const changed = ref(false)
const error = ref<string | null>(null)
const text = (value: unknown) => (value instanceof Error ? value.message : String(value))

watch(() => props.environment?.id, async (id) => {
  preview.value = null
  changed.value = false
  error.value = null
  if (!id) return
  try {
    const result = await previewDestroy.mutateAsync(id)
    if (props.environment?.id === id) preview.value = result
  } catch (failure) {
    error.value = text(failure)
  }
}, { immediate: true })

const skipped = { suspended: 'environments.confirm.suspended', unreachable: 'environments.confirm.unreachable', 'no-connection': 'environments.confirm.noConnection' } as const

async function confirm() {
  const current = preview.value
  if (!current) return
  error.value = null
  try {
    const result = await destroy.mutateAsync({ id: current.id, confirmation: current.confirmation })
    if (result.status === 'changed') {
      preview.value = result.preview
      changed.value = true
      return
    }
    emit('close')
  } catch (failure) {
    error.value = text(failure)
  }
}
</script>

<template>
  <Dialog :open="!!environment" @update:open="(open) => { if (!open) emit('close') }">
    <DialogContent class="w-[560px] max-w-[92vw]" data-testid="environment-destroy-dialog">
      <DialogHeader>
        <DialogTitle>{{ t('environments.confirm.title', { name: environment?.name ?? '' }) }}</DialogTitle>
        <DialogDescription>{{ t('environments.confirm.description') }}</DialogDescription>
      </DialogHeader>
      <p v-if="changed" class="text-xs text-amber-700 dark:text-amber-300" role="alert">{{ t('environments.confirm.changed') }}</p>
      <p v-if="!preview && !error" class="text-sm text-muted-foreground" role="status">{{ t('environments.confirm.checking') }}</p>
      <div v-if="preview" class="space-y-2 text-sm" data-testid="environment-destroy-findings">
        <p v-if="preview.notInspected" class="text-amber-700 dark:text-amber-300">{{ t(skipped[preview.notInspected]) }}</p>
        <template v-else-if="preview.repositories.length">
          <p class="font-medium text-destructive">{{ t('environments.confirm.found') }}</p>
          <ul class="max-h-60 space-y-1.5 overflow-y-auto">
            <li v-for="repository in preview.repositories" :key="repository.path" class="text-xs">
              <code class="break-all">{{ repository.path }}</code>
              <span class="block text-muted-foreground">
                <template v-if="repository.unreadable">{{ t('environments.confirm.unreadable') }}</template>
                <template v-else>
                  <span v-if="repository.uncommitted" class="mr-3">{{ t('environments.confirm.uncommitted', {}, repository.uncommitted) }}</span>
                  <span v-if="repository.unpushed" class="mr-3">{{ t('environments.confirm.unpushed', {}, repository.unpushed) }}</span>
                  <span v-if="repository.stashes">{{ t('environments.confirm.stashes', {}, repository.stashes) }}</span>
                </template>
              </span>
            </li>
          </ul>
        </template>
        <p v-else-if="!preview.incomplete" class="text-muted-foreground">{{ t('environments.confirm.clean') }}</p>
        <p v-if="preview.incomplete" class="text-amber-700 dark:text-amber-300">{{ t('environments.confirm.incomplete') }}</p>
        <p v-if="preview.activeSessions" class="text-destructive">{{ t('environments.confirm.activeSessions', {}, preview.activeSessions) }}</p>
      </div>
      <p v-if="error" class="break-words text-xs text-destructive" role="alert">{{ error }}</p>
      <DialogFooter>
        <Button variant="outline" @click="emit('close')">{{ t('environments.confirm.keep') }}</Button>
        <Button variant="destructive" :disabled="!preview || destroy.isPending.value" data-testid="environment-destroy-confirm" @click="confirm">{{ t('environments.confirm.destroy') }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
