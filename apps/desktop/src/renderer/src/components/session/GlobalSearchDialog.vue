<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useShortcut } from '@/composables/useShortcuts'
import { Search, MessageSquare, Plus, X } from '@/components/icons/app-icons'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { globalSearchOpen, pendingSearch } from '@/composables/useGlobalSearch'
import { useUnifiedSessions } from '@/composables/useUnifiedSessions'
import { useSessionSearch } from '@/composables/useSessionSearch'
import { t } from '@/i18n'

const { unifiedSessions, open, createNewSession } = useUnifiedSessions()
const query = ref('')
const input = ref<HTMLInputElement | null>(null)
const selected = ref(0)
const scope = ref<'all' | 'chats' | 'actions'>('all')
const { matches, searching, error } = useSessionSearch(query, unifiedSessions)
const chats = computed(() => scope.value === 'actions' ? [] : query.value.trim() ? matches.value : unifiedSessions.value.slice(0, 8).map(session => ({ session, snippet: null, agentId: undefined })))
const showAction = computed(() => scope.value !== 'chats' && (!query.value.trim() || t('sessions.sidebar.newSession').toLowerCase().includes(query.value.trim().toLowerCase())))
const count = computed(() => chats.value.length + Number(showAction.value))
let previousFocus: HTMLElement | null = null
watch(globalSearchOpen, async value => {
  if (value) {
    previousFocus = document.activeElement as HTMLElement | null
    query.value = ''; scope.value = 'all'; selected.value = 0
    await nextTick(); input.value?.focus()
  } else {
    query.value = ''
    previousFocus?.focus()
  }
})
watch([query, scope], () => { selected.value = 0 })
// A later batch may insert a more recent chat ahead of the keyboard selection.
watch(chats, (items, previous) => {
  if (!selected.value) return
  const offset = Number(showAction.value)
  const id = previous[selected.value - offset]?.session.localId
  const next = items.findIndex(item => item.session.localId === id)
  selected.value = next < 0 ? 0 : next + offset
})
function move(direction: number) {
  if (!count.value) return
  selected.value = (selected.value + direction + count.value) % count.value
  void nextTick(() => document.getElementById(`global-search-${selected.value}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
}
function choose(index = selected.value) {
  if (showAction.value && index === 0) void createNewSession()
  else {
    const match = chats.value[index - Number(showAction.value)]
    if (!match) return
    const sessionId = open(match.session)
    pendingSearch.value = sessionId && match.snippet ? { sessionId, agentId: match.agentId, query: query.value.trim() } : null
  }
  globalSearchOpen.value = false
}
function trapFocus(event: KeyboardEvent) {
  if (event.key !== 'Tab') return
  const root = (event.currentTarget as HTMLElement)
  const nodes = [...root.querySelectorAll<HTMLElement>('input, button')]
  const index = nodes.indexOf(document.activeElement as HTMLElement)
  event.preventDefault()
  nodes[(index + (event.shiftKey ? -1 : 1) + nodes.length) % nodes.length]?.focus()
}
useShortcut('search', () => { globalSearchOpen.value = !globalSearchOpen.value })
useShortcut('newSession', () => {
  globalSearchOpen.value = false
  void createNewSession()
})
useShortcut('find', () => {
  if (globalSearchOpen.value) return
  const transcripts = [...document.querySelectorAll<HTMLElement>('[data-conversation-transcript]')].filter(node => node.getClientRects().length)
  const chat = document.activeElement?.closest('[data-chat]')
  const target = transcripts.find(node => node.contains(document.activeElement) || chat?.contains(node))
  const diff = [...document.querySelectorAll<HTMLInputElement>('[data-diff-find]')].find(node => node.getClientRects().length)
  if (!target && diff) diff.focus()
  else (target ?? transcripts[0])?.dispatchEvent(new Event('conversation-find'))
})
</script>

<template>
  <Dialog v-model:open="globalSearchOpen">
    <DialogContent class="min-w-0 max-w-2xl grid-cols-1 gap-0 overflow-hidden rounded-2xl p-0">
      <div class="flex min-h-0 min-w-0 max-w-full flex-col" @keydown="trapFocus" @keydown.down.prevent.stop="move(1)" @keydown.up.prevent.stop="move(-1)">
        <DialogTitle class="sr-only">{{ t('sessions.search.placeholder') }}</DialogTitle>
        <div class="flex min-w-0 shrink-0 items-center gap-3 border-b px-5 py-4">
          <Search class="size-5 shrink-0 text-muted-foreground" />
          <input ref="input" v-model="query" class="min-w-0 flex-1 bg-transparent text-lg outline-none" :placeholder="t('sessions.search.placeholder')" :aria-label="t('sessions.search.placeholder')" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="global-search-results" :aria-activedescendant="count ? `global-search-${selected}` : undefined" @keydown.enter.prevent="choose()" />
          <button class="rounded p-1 text-muted-foreground hover:bg-accent" :aria-label="t('sessions.search.close')" @click="globalSearchOpen = false"><X class="size-4" /></button>
        </div>
        <div id="global-search-results" role="listbox" :aria-label="t('sessions.search.placeholder')" class="min-h-0 min-w-0 overflow-x-hidden overflow-y-auto p-2" style="height: min(360px, calc(100dvh - 12rem))">
          <template v-if="showAction">
            <p class="px-3 py-2 text-xs text-muted-foreground">{{ t('sessions.search.actions') }}</p>
            <button id="global-search-0" role="option" :aria-selected="selected === 0" class="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left" :class="selected === 0 ? 'bg-accent' : 'hover:bg-accent/50'" @mousemove="selected = 0" @click="choose(0)"><Plus class="size-4" />{{ t('sessions.sidebar.newSession') }}</button>
          </template>
          <p v-if="scope !== 'actions'" class="px-3 py-2 text-xs text-muted-foreground">{{ t('sessions.search.chats') }}</p>
          <p v-if="query.trim() && searching && scope !== 'actions'" role="status" class="px-3 py-2 text-sm text-muted-foreground">{{ t('sessions.search.searching') }}</p>
          <p v-else-if="error && query.trim()" role="status" class="px-3 py-2 text-sm text-destructive">{{ t('sessions.search.error') }}</p>
          <button v-for="(match, index) in chats" :id="`global-search-${index + Number(showAction)}`" :key="match.session.localId" role="option" :aria-selected="selected === index + Number(showAction)" class="flex w-full min-w-0 max-w-full items-start gap-3 rounded-lg px-3 py-3 text-left" :class="selected === index + Number(showAction) ? 'bg-accent' : 'hover:bg-accent/50'" @mousemove="selected = index + Number(showAction)" @click="choose(index + Number(showAction))">
            <MessageSquare class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span class="min-w-0 flex-1 overflow-hidden"><span class="block truncate text-sm">{{ match.session.title }}</span><span v-if="match.snippet" class="mt-1 line-clamp-2 break-words text-xs text-muted-foreground">{{ match.snippet }}</span></span>
            <span class="max-w-32 shrink-0 truncate text-xs text-muted-foreground">{{ match.session.projectName || t('sessions.general') }}</span>
          </button>
          <p v-if="!count && !searching" role="status" class="px-3 py-6 text-center text-sm text-muted-foreground">{{ t('sessions.search.empty') }}</p>
        </div>
        <div class="flex min-w-0 shrink-0 flex-wrap items-center gap-1 border-t p-2">
          <button v-for="tab in (['all', 'chats', 'actions'] as const)" :key="tab" class="rounded-lg px-3 py-1.5 text-sm" :class="scope === tab ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent/50'" :aria-pressed="scope === tab" @click="scope = tab">{{ t(`sessions.search.${tab}`) }}</button>
          <span class="ml-auto pr-2 text-xs text-muted-foreground">{{ t('sessions.search.keyboardHint') }}</span>
        </div>
      </div>
    </DialogContent>
  </Dialog>
</template>
