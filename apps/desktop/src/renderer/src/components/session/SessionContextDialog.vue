<script setup lang="ts">
import { computed, ref, toRaw } from 'vue'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { contextText, type ContextPreview } from '@shared/session-context'
import { composeHistory } from '@shared/transcript-history'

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
    error.value = 'Image missing or damaged. Deselect it before continuing.'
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
  return p ? composeHistory(p.objective, p.recent, contextText(p.notes)) : ''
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
        <DialogTitle>{{ target ? 'Switch to ' + target.harness + ' · ' + target.model : 'Session context' }}</DialogTitle>
        <DialogDescription>
          {{ target ? 'Review what the new harness will receive with the next message.' : 'Keep decisions and references available across harnesses. Changes are stored locally.' }}
        </DialogDescription>
      </DialogHeader>
      <div v-if="preview" class="min-h-0 space-y-4 overflow-y-auto pr-2 text-sm">
        <div v-if="target" class="space-y-1 rounded-md bg-muted p-3">
          <p v-if="preview.agencyMode === 'solo'" class="font-medium">Pause the team and continue as {{ preview.role }} in solo mode. Peer messaging stops until you switch this role to a team harness.</p>
          <p v-else-if="preview.agencyMode === 'team'" class="font-medium">Run {{ preview.role }} with team coordination. This allows the team to resume.</p>
          <p>Permissions · <strong>{{ preview.permission }}</strong></p>
          <p v-if="preview.held">Switching immediately resumes the interrupted turn with its pending input.</p>
          <p v-else>Work continues in this workspace when you send a message.</p>
          <p v-if="preview.pendingImages.length">{{ preview.pendingImages.length }} interrupted images · {{ preview.imageInput ? 'Originals included automatically' : 'Select each and add a description to continue without originals' }}</p>
        </div>
        <p v-if="preview.missing" class="text-amber-600">{{ preview.missing }} transcript segments or attachments unavailable. Review the context before continuing.</p>
        <div>
          <div class="mb-2 flex items-center justify-between">
            <label for="context-summary" class="font-medium">Summary and decisions</label>
            <button class="text-xs underline" @click="preview.notes.summary = preview.suggested">Use latest excerpts</button>
          </div>
          <textarea id="context-summary" v-model="preview.notes.summary" rows="7" maxlength="6500"
            class="w-full resize-y rounded-md border bg-background p-3 text-xs leading-relaxed" />
          <p class="text-xs text-muted-foreground">Review these local excerpts for outdated decisions. Saved edits are kept until you replace them.</p>
          <p v-if="preview.updated" class="mt-1 text-xs text-muted-foreground">Last recorded activity · {{ new Date(preview.updated).toLocaleString() }}</p>
        </div>
        <div v-for="(pin, index) in preview.notes.pins" :key="index" class="flex items-start gap-2 border-l-2 border-primary pl-2 text-xs">
          <span class="flex-1 whitespace-pre-wrap break-words">{{ pin }}</span>
          <button class="underline" @click="preview.notes.pins.splice(index, 1)">Unpin</button>
        </div>
        <details>
          <summary class="cursor-pointer font-medium">Find and pin earlier messages</summary>
          <input v-model="query" type="search" placeholder="Search conversation" class="my-2 w-full rounded border bg-background p-2">
          <div v-for="(line, index) in matches" :key="index" class="flex items-start gap-2 border-b py-2 text-xs">
            <span class="line-clamp-4 flex-1 break-words">{{ line }}</span>
            <button :disabled="preview.notes.pins.includes(line)" class="underline disabled:opacity-40" @click="preview.notes.pins.push(line)">Pin</button>
          </div>
        </details>
        <section v-if="preview.images.length">
          <p class="font-medium">Image references · {{ preview.notes.images.length }} selected</p>
          <p class="mb-2 text-xs text-muted-foreground">{{ preview.imageInput ? 'Selected originals are attached once. Model support may vary.' : 'This adapter receives descriptions only. Add a description for each selection.' }}</p>
          <div v-for="image in preview.images" :key="image.digest" class="flex items-center gap-3 border-t py-2">
            <input v-model="preview.notes.images" type="checkbox" :value="image.digest" :aria-label="image.name">
            <button v-if="!thumbnails[image.digest]" class="text-xs underline" @click="viewImage(image.digest)">Preview</button>
            <img v-else class="max-h-40 max-w-[45%] rounded object-contain" :src="thumbnails[image.digest]" :alt="image.name">
            <div class="min-w-0 flex-1 text-xs">
              <p class="truncate">{{ image.name }} · {{ image.source }}<strong v-if="preview.pendingImages.includes(image.digest)"> · Interrupted input</strong></p>
              <input v-if="preview.notes.images.includes(image.digest)" v-model="preview.notes.captions[image.digest]" maxlength="500"
                class="mt-1 w-full rounded border bg-background p-1.5" placeholder="Describe this image">
            </div>
          </div>
        </section>
        <label v-if="!preview.agencyMode" class="flex items-start gap-2 text-xs">
          <input v-model="preview.notes.search" type="checkbox">
          Allow supported project harnesses to search this session’s visible chat and retrieve selected images through MCP.
        </label>
        <details>
          <summary class="cursor-pointer font-medium">Outgoing history · {{ payload.length.toLocaleString() }} characters</summary>
          <pre class="mt-2 whitespace-pre-wrap break-words rounded bg-muted p-3 text-xs">{{ payload }}</pre>
        </details>
      </div>
      <p v-else-if="!error" class="text-sm text-muted-foreground">Reading conversation…</p>
      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <div class="flex items-center gap-2">
        <Button variant="ghost" :disabled="busy" @click="show(target?.harness, target?.model)">Reload</Button>
        <Button class="ml-auto" variant="outline" :disabled="busy" @click="open = false">Cancel</Button>
        <Button :disabled="busy || !preview" @click="submit">
          {{ busy ? 'Saving…' : !target ? 'Save context' : preview?.agencyMode === 'solo' ? 'Continue solo' : preview?.agencyMode === 'team' ? 'Switch role and enable team' : preview?.held ? 'Switch and continue' : 'Switch harness' }}
        </Button>
      </div>
    </DialogContent>
  </Dialog>
</template>
