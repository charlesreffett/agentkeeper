<script setup lang="ts">
import { computed, ref, toRaw } from 'vue'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { contextText, type ContextPreview } from '@shared/session-context'
import { composeHistory } from '@shared/transcript-history'
import { formatters, t } from '@/i18n'

const props = defineProps<{ id: string }>()
const emit = defineEmits<{ busy: [value: boolean]; switched: [model: string, harness: string] }>()
const open = ref(false)
const busy = ref(false)
const error = ref('')
const preview = ref<ContextPreview>()
const target = ref<{ harness: string; model: string }>()
const query = ref('')
const thumbnails = ref<Record<string, string>>({})
async function viewImage(key: string) {
  try {
    thumbnails.value[key] = await window.agentkeeper.sessions.contextImage(props.id, key)
  } catch {
    error.value = t('sessions.contextDialog.imageDamaged')
  }
}
let generation = 0

async function show(harness?: string, model?: string) {
  const request = ++generation
  target.value = harness && model ? { harness, model } : undefined
  query.value = ''
  error.value = ''
  preview.value = undefined
  thumbnails.value = {}
  open.value = true
  try {
    const data = await window.agentkeeper.sessions.previewContext(props.id, harness, model)
    if (request === generation) preview.value = data
  } catch (e) {
    if (request === generation) error.value = String(e)
  }
}
defineExpose({ show })

const matches = computed(() => preview.value?.sources.filter(line =>
  line.toLowerCase().includes(query.value.trim().toLowerCase())).slice(-25).reverse() ?? [])
const payload = computed(() => {
  const p = preview.value
  return p ? composeHistory(p.objective, p.recent,
    { notes: contextText(p.notes), activity: p.activity, omitted: p.omitted, search: !p.agencyMode && p.notes.search }) : ''
})

async function submit() {
  if (!preview.value || busy.value) return
  busy.value = true
  emit('busy', true)
  error.value = ''
  try {
    const choice = { ...toRaw(preview.value.notes), revision: preview.value.revision }
    if (target.value) {
      const { harness, model } = target.value
      const result = await window.agentkeeper.sessions.setModel(props.id, model, harness, choice)
      if (!result.ok) throw new Error(result.message)
      emit('switched', model, harness)
    } else {
      await window.agentkeeper.sessions.saveContext(props.id, choice)
    }
    open.value = false
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
    emit('busy', false)
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="value => { if (!busy) open = value }">
    <DialogContent class="flex max-h-[85vh] w-[min(640px,94vw)] max-w-none flex-col gap-4 overflow-hidden">
      <DialogHeader>
        <DialogTitle>{{ target ? t('sessions.contextDialog.switchTo', { harness: target.harness, model: target.model }) : t('sessions.contextDialog.title') }}</DialogTitle>
        <DialogDescription>
          {{ target ? t('sessions.contextDialog.switchDescription') : t('sessions.contextDialog.description') }}
        </DialogDescription>
      </DialogHeader>
      <div v-if="preview" class="min-h-0 space-y-4 overflow-y-auto pr-2 text-sm">
        <div v-if="target" class="space-y-1 rounded-md bg-muted p-3">
          <p v-if="preview.agencyMode === 'solo'" class="font-medium">{{ t('sessions.contextDialog.soloNotice', { role: preview.role }) }}</p>
          <p v-else-if="preview.agencyMode === 'team'" class="font-medium">{{ t('sessions.contextDialog.teamNotice', { role: preview.role }) }}</p>
          <p>{{ t('sessions.contextDialog.permissions') }} · <strong>{{ preview.permission }}</strong></p>
          <p v-if="preview.held">{{ t('sessions.contextDialog.heldNotice') }}</p>
          <p v-else>{{ t('sessions.contextDialog.continueNotice') }}</p>
          <p v-if="preview.pendingImages.length">{{ t('sessions.contextDialog.interruptedImages', {}, preview.pendingImages.length) }} · {{ preview.imageInput ? t('sessions.contextDialog.originalsIncluded') : t('sessions.contextDialog.describeToContinue') }}</p>
        </div>
        <p v-if="preview.missing" class="text-amber-600">{{ t('sessions.contextDialog.missing', {}, preview.missing) }}</p>
        <div>
          <div class="mb-2 flex items-center justify-between">
            <label for="context-summary" class="font-medium">{{ t('sessions.contextDialog.summaryLabel') }}</label>
            <button class="text-xs underline" @click="preview.notes.summary = preview.suggested">{{ t('sessions.contextDialog.useLatest') }}</button>
          </div>
          <textarea id="context-summary" v-model="preview.notes.summary" rows="7" maxlength="6500"
            class="w-full resize-y rounded-md border bg-background p-3 text-xs leading-relaxed" />
          <p class="text-xs text-muted-foreground">{{ t('sessions.contextDialog.summaryHint') }}</p>
          <p v-if="preview.updated" class="mt-1 text-xs text-muted-foreground">{{ t('sessions.contextDialog.lastActivity', { time: formatters.dateTime(preview.updated) }) }}</p>
        </div>
        <div v-for="(pin, index) in preview.notes.pins" :key="index" class="flex items-start gap-2 border-l-2 border-primary pl-2 text-xs">
          <span class="flex-1 whitespace-pre-wrap break-words">{{ pin }}</span>
          <button class="underline" @click="preview.notes.pins.splice(index, 1)">{{ t('sessions.contextDialog.unpin') }}</button>
        </div>
        <details>
          <summary class="cursor-pointer font-medium">{{ t('sessions.contextDialog.findAndPin') }}</summary>
          <input v-model="query" type="search" :placeholder="t('sessions.contextDialog.searchPlaceholder')" class="my-2 w-full rounded border bg-background p-2">
          <div v-for="(line, index) in matches" :key="index" class="flex items-start gap-2 border-b py-2 text-xs">
            <span class="line-clamp-4 flex-1 break-words">{{ line }}</span>
            <button :disabled="preview.notes.pins.includes(line)" class="underline disabled:opacity-40" @click="preview.notes.pins.push(line)">{{ t('sessions.contextDialog.pin') }}</button>
          </div>
        </details>
        <section v-if="preview.images.length">
          <p class="font-medium">{{ t('sessions.contextDialog.imageReferences', { count: formatters.number(preview.notes.images.length) }) }}</p>
          <p class="mb-2 text-xs text-muted-foreground">{{ preview.imageInput ? t('sessions.contextDialog.originalsAttached') : t('sessions.contextDialog.descriptionsOnly') }}</p>
          <div v-for="image in preview.images" :key="image.digest" class="flex items-center gap-3 border-t py-2">
            <input v-model="preview.notes.images" type="checkbox" :value="image.digest" :aria-label="image.name">
            <button v-if="!thumbnails[image.digest]" class="text-xs underline" @click="viewImage(image.digest)">{{ t('sessions.contextDialog.preview') }}</button>
            <img v-else class="max-h-40 max-w-[45%] rounded object-contain" :src="thumbnails[image.digest]" :alt="image.name">
            <div class="min-w-0 flex-1 text-xs">
              <p class="truncate">{{ image.name }} · {{ image.source }}<strong v-if="preview.pendingImages.includes(image.digest)"> · {{ t('sessions.contextDialog.interruptedInput') }}</strong></p>
              <input v-if="preview.notes.images.includes(image.digest)" v-model="preview.notes.captions[image.digest]" maxlength="500"
                class="mt-1 w-full rounded border bg-background p-1.5" :placeholder="t('sessions.contextDialog.describeImage')">
            </div>
          </div>
        </section>
        <label v-if="!preview.agencyMode" class="flex items-start gap-2 text-xs">
          <input v-model="preview.notes.search" type="checkbox">
          {{ t('sessions.contextDialog.allowSearch') }}
        </label>
        <details>
          <summary class="cursor-pointer font-medium">{{ t('sessions.contextDialog.outgoingHistory', { count: formatters.number(payload.length) }, payload.length) }}</summary>
          <pre class="mt-2 whitespace-pre-wrap break-words rounded bg-muted p-3 text-xs">{{ payload }}</pre>
        </details>
      </div>
      <p v-else-if="!error" class="text-sm text-muted-foreground">{{ t('sessions.contextDialog.reading') }}</p>
      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <div class="flex items-center gap-2">
        <Button variant="ghost" :disabled="busy" @click="show(target?.harness, target?.model)">{{ t('sessions.contextDialog.reload') }}</Button>
        <Button class="ml-auto" variant="outline" :disabled="busy" @click="open = false">{{ t('sessions.contextDialog.cancel') }}</Button>
        <Button :disabled="busy || !preview" @click="submit">
          {{ busy ? t('sessions.contextDialog.saving') : !target ? t('sessions.contextDialog.save') : preview?.agencyMode === 'solo' ? t('sessions.contextDialog.continueSolo') : preview?.agencyMode === 'team' ? t('sessions.contextDialog.enableTeam') : preview?.held ? t('sessions.contextDialog.switchAndContinue') : t('sessions.contextDialog.switchHarness') }}
        </Button>
      </div>
    </DialogContent>
  </Dialog>
</template>
