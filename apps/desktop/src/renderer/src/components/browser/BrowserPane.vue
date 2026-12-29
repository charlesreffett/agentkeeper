<script setup lang="ts">
import { shortcutLabel, withShortcut } from '@/composables/useShortcuts'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { connectionKind, loopbackPort, type BrowserCommand, type BrowserTab } from '@shared/browser'
import { runtimeOf } from '@shared/runtime-identity'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ArrowLeft, ArrowRight, Bot, ChevronDown, ChevronUp, Code2, ExternalLink, Globe, Lock, LockOpen, MoreHorizontal, RefreshCw, Search, ServerIcon, SquareMousePointer, SquarePen, X } from '@/components/icons/app-icons'
import AnnotationDialog from '@/components/browser/AnnotationDialog.vue'
import { useBrowserTabs } from '@/composables/useBrowserTabs'
import { isLiveRun, useActionRuns } from '@/composables/useProjectActions'
import { elementAttachments } from '@/lib/browserAttachment'
import { useRightPanelStore } from '@/stores/rightPanel'
import { useSessionStore } from '@/stores/sessions'
import { t } from '@/i18n'

const props = defineProps<{ pageId?: string }>()
const sessions = useSessionStore()
const store = useRightPanelStore()
const session = computed(() => sessions.currentSession ?? null)
const { sessionId, active, go, command } = useBrowserTabs(() => session.value, () => props.pageId)

const { runs } = useActionRuns(() => session.value?.worktreePath ?? session.value?.projectPath)
const servers = computed(() => [...new Set(runs.value.filter((run) => run.url && isLiveRun(run)).map((run) => run.url!))])

function report(error: unknown) {
  toast.error(t('shell.browser.failed'), { description: error instanceof Error ? error.message : String(error) })
}
function run(action: Promise<unknown>) {
  void action.catch(report)
}
const act = (name: BrowserCommand) => run(command(name))

const addressInput = ref<HTMLInputElement | null>(null)
const address = ref('')
const editing = ref(false)
watch(() => [active.value?.id, active.value?.url] as const, ([id, url], previous) => {
  if (editing.value && id === previous?.[0]) return
  address.value = url && url !== 'about:blank' ? url : ''
}, { immediate: true })

function submitAddress() {
  const value = address.value.trim()
  if (!value || active.value?.owner === 'agent') return
  addressInput.value?.blur()
  open(value)
}
function open(url: string) {
  run(go.mutateAsync(url))
}
function openExternal(tab: BrowserTab) {
  run(window.agentkeeper.links.openExternal(runtimeOf(tab.sessionLocalId), tab.url))
}
// The bar must name the page on screen, not an address that was typed or refused.
function onAddressBlur() {
  editing.value = false
  if (active.value) address.value = active.value.url
}
function resetAddress() {
  addressInput.value?.blur()
}
// Its own line: the address field has no room for both in a narrow panel.
const machineAddress = computed(() => {
  const tab = active.value
  return tab?.machine && loopbackPort(tab.url) !== null ? t('shell.browser.machine', { address: new URL(tab.url).host, machine: tab.machine }) : ''
})
const blockedPort = computed(() => active.value?.blockedPorts[0] ?? null)
function allowPort() {
  if (active.value && blockedPort.value !== null) run(window.agentkeeper.browser.allowPort(active.value.id, blockedPort.value))
}
const connection = computed(() => (active.value ? connectionKind(active.value.url) : null))
const connectionLabel = computed(() => (connection.value ? t(`shell.browser.${connection.value}`) : ''))
const isAgentTab = computed(() => active.value?.owner === 'agent')

const ACTION_KEYS: Record<string, 'open' | 'click' | 'type' | 'press' | 'screenshot' | 'eval'> = {
  browser_open: 'open',
  browser_navigate: 'open',
  browser_click: 'click',
  browser_type: 'type',
  browser_press: 'press',
  browser_screenshot: 'screenshot',
  browser_eval: 'eval',
}
const lastAction = computed(() => {
  const action = active.value?.lastAction
  return action ? t(`shell.browser.lastAction.${ACTION_KEYS[action.tool] ?? 'read'}`, { detail: action.detail }) : ''
})

const finding = ref(false)
const findText = ref('')
const findInput = ref<HTMLInputElement | null>(null)
const matches = ref<{ active: number; matches: number } | null>(null)
function openFind() {
  if (!active.value) return
  finding.value = true
  void nextTick(() => { findInput.value?.focus(); findInput.value?.select() })
}
function find(options: { forward?: boolean; next?: boolean } = {}) {
  if (!active.value) return
  if (!findText.value) matches.value = null
  run(window.agentkeeper.browser.find(active.value.id, findText.value, options))
}
function closeFind() {
  if (!finding.value) return
  finding.value = false
  matches.value = null
  if (active.value) run(window.agentkeeper.browser.find(active.value.id, ''))
}

const picking = ref<string | null>(null)
async function pick() {
  const tab = active.value
  const owner = sessionId.value
  if (!tab) return
  if (picking.value) return cancelPick()
  picking.value = tab.id
  try {
    const picked = await window.agentkeeper.browser.pickElement(tab.id)
    if (!picked) return
    store.pendingAttachments = { session: owner, attachments: elementAttachments(picked) }
    toast.success(t('shell.browser.picked'))
  } catch (error) {
    report(error)
  } finally {
    if (picking.value === tab.id) picking.value = null
  }
}
function cancelPick() {
  if (!picking.value) return
  // The tab may already be gone.
  void window.agentkeeper.browser.cancelPick(picking.value).catch(() => {})
  picking.value = null
}

const annotation = ref<{ session: string; url: string; image: string } | null>(null)
async function annotate() {
  const tab = active.value
  if (!tab) return
  const owner = sessionId.value
  try {
    annotation.value = { session: owner, url: tab.url, image: await window.agentkeeper.browser.screenshot(tab.id) }
  } catch (error) {
    report(error)
  }
}

watch(() => active.value?.id, () => {
  cancelPick()
  finding.value = false
  matches.value = null
})

const stopFound = window.agentkeeper.browser.onFound((result) => {
  if (finding.value && findText.value && result.tabId === active.value?.id) matches.value = result
})
const stopShortcut = window.agentkeeper.browser.onShortcut((event) => {
  if (event.tabId !== active.value?.id) return
  if (event.action === 'find') return openFind()
  if (event.action !== 'address') return
  addressInput.value?.focus()
  addressInput.value?.select()
})
onBeforeUnmount(() => {
  stopFound()
  stopShortcut()
  cancelPick()
})
</script>

<template>
  <p v-if="!session" class="p-4 text-sm text-muted-foreground">{{ t('shell.browser.noSession') }}</p>
  <div v-else class="flex h-full min-h-0 flex-col">
    <div class="flex items-center gap-0.5 border-b p-2">
      <Button variant="ghost" size="icon" class="size-7" :disabled="!active?.canGoBack" :title="isAgentTab ? t('shell.browser.back') : withShortcut(t('shell.browser.back'), 'back')" :aria-label="t('shell.browser.back')" @click="act('back')"><ArrowLeft /></Button>
      <Button variant="ghost" size="icon" class="size-7" :disabled="!active?.canGoForward" :title="isAgentTab ? t('shell.browser.forward') : withShortcut(t('shell.browser.forward'), 'forward')" :aria-label="t('shell.browser.forward')" @click="act('forward')"><ArrowRight /></Button>
      <Button v-if="active?.loading" variant="ghost" size="icon" class="size-7" :title="t('shell.browser.stop')" :aria-label="t('shell.browser.stop')" @click="act('stop')"><X /></Button>
      <Button v-else variant="ghost" size="icon" class="size-7" :disabled="!active" :title="isAgentTab ? t('shell.browser.reload') : withShortcut(t('shell.browser.reload'), 'reload')" :aria-label="t('shell.browser.reload')" @click="act('reload')"><RefreshCw /></Button>

      <form class="mx-1 flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-input bg-background px-2 focus-within:ring-2 focus-within:ring-ring" @submit.prevent="submitAddress">
        <span v-if="connection" role="img" class="flex shrink-0" :title="connectionLabel" :aria-label="connectionLabel">
          <Lock v-if="connection === 'secure'" class="size-3.5 text-muted-foreground" />
          <Globe v-else-if="connection === 'local'" class="size-3.5 text-muted-foreground" />
          <LockOpen v-else class="size-3.5 text-destructive" />
        </span>
        <input
          ref="addressInput"
          v-model="address"
          type="text"
          inputmode="url"
          autocomplete="off"
          spellcheck="false"
          class="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none placeholder:font-sans placeholder:text-muted-foreground"
          :readonly="isAgentTab"
          :title="isAgentTab ? undefined : withShortcut(t('shell.browser.address'), 'address')"
          :aria-label="t('shell.browser.address')"
          :placeholder="t('shell.browser.addressPlaceholder')"
          @focus="editing = true; addressInput?.select()"
          @blur="onAddressBlur"
          @keydown.esc.prevent="resetAddress"
        />
        <span
          v-if="active"
          class="max-w-28 shrink-0 truncate text-xs"
          :class="isAgentTab ? 'font-medium text-primary' : 'text-muted-foreground'"
          :title="isAgentTab ? t('shell.browser.agentProfileHint') : t('shell.browser.userProfileHint')"
        >{{ isAgentTab ? `${t('shell.browser.agentProfile')} · ${active?.sessionLocalId}` : t('shell.browser.userProfile') }}</span>
      </form>

      <Button variant="ghost" size="icon" class="size-7" :class="picking && 'bg-accent text-accent-foreground'" :disabled="!active || !!active.error" :aria-pressed="!!picking" :title="t('shell.browser.pick')" :aria-label="t('shell.browser.pick')" @click="pick"><SquareMousePointer /></Button>
      <Button variant="ghost" size="icon" class="size-7" :disabled="!active || !!active.error" :title="t('shell.browser.annotate')" :aria-label="t('shell.browser.annotate')" @click="annotate"><SquarePen /></Button>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" size="icon" class="size-7" :disabled="!active" :title="t('shell.browser.more')" :aria-label="t('shell.browser.more')"><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent v-if="active" align="end">
          <DropdownMenuItem @select="openExternal(active)"><ExternalLink class="size-4" />{{ t('shell.browser.openExternal') }}</DropdownMenuItem>
          <DropdownMenuItem @select="openFind"><Search class="size-4" />{{ t('shell.browser.find') }}<DropdownMenuShortcut v-if="!isAgentTab" aria-hidden="true">{{ shortcutLabel('find') }}</DropdownMenuShortcut></DropdownMenuItem>
          <DropdownMenuItem @select="act('devtools')"><Code2 class="size-4" />{{ t('shell.browser.devTools') }}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem @select="act('zoomIn')">{{ t('shell.browser.zoomIn') }}<DropdownMenuShortcut v-if="!isAgentTab" aria-hidden="true">{{ shortcutLabel('zoomIn') }}</DropdownMenuShortcut></DropdownMenuItem>
          <DropdownMenuItem @select="act('zoomOut')">{{ t('shell.browser.zoomOut') }}<DropdownMenuShortcut v-if="!isAgentTab" aria-hidden="true">{{ shortcutLabel('zoomOut') }}</DropdownMenuShortcut></DropdownMenuItem>
          <DropdownMenuItem @select="act('zoomReset')">{{ t('shell.browser.zoomReset', { percent: `${Math.round(active.zoom * 100)}%` }) }}<DropdownMenuShortcut v-if="!isAgentTab" aria-hidden="true">{{ shortcutLabel('actualSize') }}</DropdownMenuShortcut></DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>

    <p v-if="machineAddress" class="flex items-center gap-1.5 border-b px-3 py-1 text-xs text-muted-foreground" data-testid="browser-machine" :title="t('shell.browser.machineHint', { machine: active!.machine! })">
      <ServerIcon class="size-3.5 shrink-0" aria-hidden="true" /><span class="truncate">{{ machineAddress }}</span>
    </p>
    <form v-if="finding" class="flex items-center gap-1 border-b px-2 py-1.5" @submit.prevent="find({ next: true })">
      <input
        ref="findInput"
        v-model="findText"
        type="text"
        class="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :aria-label="t('shell.browser.find')"
        :placeholder="t('shell.browser.find')"
        @input="find()"
        @keydown.esc.prevent="closeFind"
      />
      <span v-if="matches" class="text-xs tabular-nums text-muted-foreground" role="status">{{ t('shell.browser.findMatches', { active: matches.active, matches: matches.matches }) }}</span>
      <Button type="button" variant="ghost" size="icon" class="size-7" :title="t('shell.browser.findPrevious')" :aria-label="t('shell.browser.findPrevious')" @click="find({ next: true, forward: false })"><ChevronUp /></Button>
      <Button type="submit" variant="ghost" size="icon" class="size-7" :title="t('shell.browser.findNext')" :aria-label="t('shell.browser.findNext')"><ChevronDown /></Button>
      <Button type="button" variant="ghost" size="icon" class="size-7" :title="t('shell.browser.findClose')" :aria-label="t('shell.browser.findClose')" @click="closeFind"><X /></Button>
    </form>
    <p v-if="picking" class="border-b bg-accent px-3 py-1.5 text-xs text-accent-foreground" role="status">{{ t('shell.browser.picking') }}</p>
    <p v-else-if="lastAction" class="flex items-center gap-1.5 truncate border-b px-3 py-1.5 text-xs text-muted-foreground" :title="lastAction"><Bot class="size-3.5 shrink-0" aria-hidden="true" /><span class="truncate">{{ lastAction }}</span></p>

    <div v-if="active?.machine && blockedPort !== null" class="flex items-center gap-2 border-b bg-muted px-3 py-1.5 text-xs" role="status" data-testid="browser-blocked-port">
      <span class="min-w-0 flex-1">{{ t('shell.browser.blockedPort', { address: `localhost:${blockedPort}`, machine: active.machine }) }}</span>
      <Button variant="outline" size="sm" class="h-6 shrink-0 text-xs" @click="allowPort">{{ t('shell.browser.allowPort', { address: `localhost:${blockedPort}` }) }}</Button>
    </div>

    <div data-browser-page class="min-h-0 flex-1" :style="{ anchorName: props.pageId ? `--browser-page-${props.pageId}` : '--browser-page' }">
      <div v-if="!active" class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <p class="text-sm text-muted-foreground">{{ t('shell.browser.empty') }}</p>
        <Button v-for="url in servers" :key="url" variant="outline" size="sm" @click="open(url)">{{ t('shell.browser.openServer', { url }) }}</Button>
      </div>
      <div v-else-if="active.error" class="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
        <p class="text-sm font-medium">{{ t('shell.browser.loadFailed') }}</p>
        <p class="max-w-full break-words font-mono text-xs text-muted-foreground">{{ active.error }}</p>
        <Button variant="outline" size="sm" class="mt-2" @click="act('reload')">{{ t('shell.browser.retry') }}</Button>
      </div>
    </div>

    <AnnotationDialog v-if="annotation" :session="annotation.session" :url="annotation.url" :image="annotation.image" @close="annotation = null" />
  </div>
</template>
