<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { RotateCcw, Search, X } from 'lucide-vue-next'
import { useEventListener } from '@vueuse/core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import { useSettingsQuery } from '@/composables/useSettingsQuery'
import { keyPress, recorder, shortcut, shortcutLabel } from '@/composables/useShortcuts'
import { isMacPlatform as mac, shortcutKeys, spokenShortcut } from '@/lib/shortcutKeys'
import {
  SHORTCUTS, shortcutCandidates, shortcutConflict, validShortcut,
  type ShortcutId, type ShortcutOverrides,
} from '@shared/shortcuts'
import { t } from '@/i18n'

const sections = {
  general: ['search', 'settings', 'shortcuts'],
  sessions: ['newSession', 'nextSession', 'previousSession', 'attention', 'stop', 'details', 'composer', 'delivery', 'pushToTalk'],
  layout: ['sidebar', 'toggle', 'files', 'diff', 'focus', 'close', 'terminal', 'newTab'],
  view: ['find', 'zoomIn', 'zoomOut', 'actualSize'],
  browser: ['address', 'reload', 'back', 'forward'],
} satisfies Record<string, ShortcutId[]>

const { settings, saveSettings } = useSettingsQuery()
const changes = computed(() => settings.value?.shortcuts ?? {})
const query = ref('')
const recording = ref<ShortcutId>()
const error = ref('')
const saved = ref(false)
const warningId = ref<ShortcutId>()
const saving = ref(false)
const testId = (id: ShortcutId, action: string) => ['shortcut', id, action].join('-')
const label = (id: ShortcutId) => t(`settings.shortcuts.actions.${id}`)
const groups = computed(() => {
  const term = query.value.trim().toLowerCase()
  return (Object.keys(sections) as (keyof typeof sections)[]).map(name => {
    const title = t(`settings.shortcuts.${name}`)
    const ids = sections[name].filter(id =>
      [title, label(id), shortcutLabel(id), spokenShortcut(shortcut(id), mac), shortcut(id)].some(value => value.toLowerCase().includes(term)))
    return { title, ids }
  }).filter(group => group.ids.length)
})

function cancel() {
  recorder.value = null
  recording.value = undefined
  error.value = ''
}
onBeforeUnmount(cancel)
useEventListener(window, 'blur', cancel)

async function save(shortcuts: ShortcutOverrides, warning?: ShortcutId) {
  cancel()
  saving.value = true
  try {
    await saveSettings({ shortcuts })
    warningId.value = warning
    saved.value = true
  } catch (e) {
    error.value = String(e)
  } finally {
    saving.value = false
  }
}

function edit(id: ShortcutId, key: string | null) {
  const conflict = key && shortcutConflict(id, key, changes.value, mac)
  if (conflict) {
    error.value = t('settings.shortcuts.conflict', { action: label(conflict) })
    return
  }
  const next = { ...changes.value, [id]: key }
  if (key === SHORTCUTS[id]) delete next[id]
  void save(next, key ? shortcutConflict(id, key, changes.value, mac, true) : undefined)
}

function record(id: ShortcutId) {
  if (saving.value) return
  if (recording.value === id) return cancel()
  saved.value = false
  error.value = ''
  recording.value = id
  recorder.value = event => {
    if (event.key === 'Escape') return cancel()
    // i18n-ignore: DOM key names
    if (event.repeat || event.isComposing || ['Meta', 'Control', 'Shift', 'Alt'].includes(event.key)) return
    const [key] = shortcutCandidates(keyPress(event), mac)
    if (!key || !validShortcut(id, key, mac)) {
      error.value = t('settings.shortcuts.reserved')
      return
    }
    edit(id, key)
  }
}
</script>

<template>
  <SettingsPage :title="t('settings.sections.shortcuts')" content-class="mx-auto w-full max-w-3xl px-4 pb-6">
    <div data-testid="shortcuts" class="space-y-5 [container-type:inline-size]">
      <div class="sticky top-0 z-10 space-y-2 border-b bg-background py-3">
        <div :data-setting-key="'settings.shortcuts.search'" class="shortcut-controls flex items-center gap-2">
          <div class="relative min-w-0 flex-1">
            <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input v-model="query" type="search" class="h-9 pl-9" data-testid="shortcut-search"
              :placeholder="t('settings.shortcuts.search')" :aria-label="t('settings.shortcuts.search')" />
          </div>
          <Button variant="outline" size="sm" data-testid="shortcuts-reset-all"
            :disabled="saving || !Object.keys(changes).length" @click="save({})">
            <RotateCcw aria-hidden="true" />{{ t('settings.shortcuts.resetAll') }}
          </Button>
        </div>
        <p v-if="error" role="alert" class="text-xs text-destructive">{{ error }}</p>
        <p v-else role="status" class="text-xs text-muted-foreground">
          <template v-if="recording">{{ t('settings.shortcuts.recording') }}</template>
          <template v-else-if="!saved">{{ t('settings.shortcuts.hint') }}</template>
          <template v-else-if="warningId">{{ t('settings.shortcuts.ambiguity', { action: label(warningId) }) }}</template>
          <template v-else>{{ t('settings.shortcuts.saved') }}</template>
        </p>
      </div>
      <section v-for="group in groups" :key="group.title" class="space-y-2">
        <h2 class="text-sm font-semibold">{{ group.title }}</h2>
        <div class="divide-y rounded-lg border bg-card">
          <div v-for="id in group.ids" :key="id"
            class="shortcut-controls flex scroll-mt-36 items-center justify-between gap-3 px-3 py-2">
            <span class="min-w-0 text-sm">{{ label(id) }}</span>
            <div class="flex shrink-0 items-center gap-1">
              <Button variant="ghost" size="sm" class="h-8 gap-1 px-1.5"
                :class="{ 'bg-accent ring-2 ring-ring': recording === id }"
                :data-testid="testId(id, 'record')" :aria-pressed="recording === id"
                :aria-label="[t('settings.shortcuts.record'), label(id), spokenShortcut(shortcut(id), mac) || t('settings.shortcuts.unassigned')].join(', ')"
                :disabled="!settings" :aria-disabled="saving" @click="record(id)" @blur="recording === id && cancel()">
                <span v-if="!shortcut(id)" class="text-xs text-muted-foreground">{{ t('settings.shortcuts.unassigned') }}</span>
                <kbd v-for="(cap, index) in shortcutKeys(shortcut(id), mac)" :key="index"
                  class="inline-flex h-6 min-w-6 items-center justify-center rounded border border-b-2 bg-muted px-1.5 font-sans text-xs">{{ cap }}</kbd>
              </Button>
              <Button variant="ghost" size="icon" class="size-7 text-muted-foreground" :data-testid="testId(id, 'clear')"
                :title="t('settings.shortcuts.clear')" :aria-label="[t('settings.shortcuts.clear'), label(id)].join(' ')"
                :disabled="!shortcut(id) || saving" @click="edit(id, null)"><X aria-hidden="true" /></Button>
              <Button variant="ghost" size="icon" class="size-7 text-muted-foreground" :data-testid="testId(id, 'reset')"
                :title="t('settings.shortcuts.reset')" :aria-label="[t('settings.shortcuts.reset'), label(id)].join(' ')"
                :disabled="!(id in changes) || saving" @click="edit(id, SHORTCUTS[id])"><RotateCcw aria-hidden="true" /></Button>
            </div>
          </div>
        </div>
      </section>
      <p v-if="!groups.length" role="status" class="py-8 text-center text-sm text-muted-foreground">{{ t('settings.shortcuts.empty') }}</p>
    </div>
  </SettingsPage>
</template>

<style scoped>
@container (width < 30rem) {
  .shortcut-controls {
    flex-direction: column;
    align-items: stretch;
    gap: 0.25rem;
  }
}
</style>
