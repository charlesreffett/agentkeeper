<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '@/i18n'
import { ArrowUp, Folder, Home, ServerIcon } from '@/components/icons/app-icons'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { displayPath, runtimeRef } from '@shared/runtime-identity'
import { useRemoteFolderRequest } from '@/composables/useFolderChooser'
import { useRemoteFolders } from '@/composables/useRemoteFolders'

const request = useRemoteFolderRequest()
const value = ref('')
const error = ref<string | null>(null)
const checking = ref(false)
const { folder, filter, listing, loading, failure, go } = useRemoteFolders(() => request.value?.runtimeId ?? null)
let typing: ReturnType<typeof setTimeout> | undefined

const titles = {
  project: () => t('shell.projects.remoteFolder.titleProject'),
  parent: () => t('shell.projects.remoteFolder.titleParent'),
  source: () => t('shell.projects.remoteFolder.titleSource'),
} as const
const title = computed(() => (request.value ? titles[request.value.purpose]() : ''))

watch(request, (next) => {
  clearTimeout(typing)
  value.value = displayPath(next?.initial)
  go(value.value)
  error.value = null
  checking.value = false
})

function browse(path: string) {
  clearTimeout(typing)
  value.value = path
  error.value = null
  go(path)
}

function onInput() {
  error.value = null
  clearTimeout(typing)
  typing = setTimeout(() => { if (value.value.trim() !== folder.value) go(value.value.trim()) }, 300)
}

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
          @input="onInput"
        />
        <p v-if="error" class="text-xs text-destructive" role="alert" data-testid="remote-folder-error">{{ error }}</p>
        <p v-else id="remote-folder-hint" class="text-xs text-muted-foreground">{{ t('shell.projects.remoteFolder.hint') }}</p>
        <div class="rounded-md border border-input">
          <div class="flex items-center gap-1 border-b border-input p-1">
            <Button type="button" variant="ghost" size="icon" class="size-7" data-testid="remote-folder-up" :disabled="!listing?.parent" :title="t('shell.projects.remoteFolder.parent')" :aria-label="t('shell.projects.remoteFolder.parent')" @click="browse(listing!.parent!)"><ArrowUp /></Button>
            <Button type="button" variant="ghost" size="icon" class="size-7" data-testid="remote-folder-home" :title="t('shell.projects.remoteFolder.home')" :aria-label="t('shell.projects.remoteFolder.home')" @click="browse('~')"><Home /></Button>
            <input
              v-model="filter"
              type="text"
              spellcheck="false"
              autocomplete="off"
              data-testid="remote-folder-filter"
              class="h-7 min-w-0 flex-1 rounded bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              :placeholder="t('shell.projects.remoteFolder.filter')"
              :aria-label="t('shell.projects.remoteFolder.filter')"
              @keydown.enter.prevent
            />
          </div>
          <div class="h-56 overflow-y-auto p-1" data-testid="remote-folder-list" :aria-busy="loading">
            <p v-if="failure" class="p-2 text-sm text-muted-foreground" role="status">{{ failure }}</p>
            <p v-else-if="!listing" class="p-2 text-sm text-muted-foreground" role="status">{{ t('shell.projects.remoteFolder.loading') }}</p>
            <template v-else-if="listing.ok">
              <p v-if="!listing.folders.length" class="p-2 text-sm text-muted-foreground" role="status">{{ filter.trim() ? t('shell.projects.remoteFolder.noMatches', { filter: filter.trim() }) : t('shell.projects.remoteFolder.empty') }}</p>
              <ul v-else :aria-label="t('shell.projects.remoteFolder.folders')">
                <li v-for="item in listing.folders" :key="item.path" class="[content-visibility:auto] [contain-intrinsic-block-size:1.75rem]">
                  <button type="button" class="flex h-7 w-full items-center gap-2 rounded px-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" :title="item.path" @click="browse(item.path)">
                    <Folder class="size-4 shrink-0 text-muted-foreground" />
                    <span class="truncate">{{ item.name }}</span>
                  </button>
                </li>
              </ul>
              <p v-if="listing.truncated" class="p-2 text-xs text-muted-foreground" data-testid="remote-folder-truncated">{{ t('shell.projects.remoteFolder.truncated') }}</p>
            </template>
          </div>
        </div>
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
