<script setup lang="ts">
import { computed, nextTick, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { VList, type VListHandle } from 'virtua/vue'
import type { DiffLine, DiffFile, DiffSource } from '@shared/diffs'
import { useDiff, useDiffTurns, useDiffCommits, useRevertTurn } from '@/composables/useDiff'
import { useRightPanelStore } from '@/stores/rightPanel'
import { highlightLines, type Token } from '@/lib/highlighter'
import { pathWithin } from '@/lib/filePath'
import { FileText } from '@/components/icons/app-icons'
import { t } from '@/i18n'
import { useSessionStore } from '@/stores/sessions'
import { useReviewNotes } from '@/composables/useReviewNotes'
import { anchorReviewNote } from '@shared/review-note-anchors'
const props = defineProps<{ worktree: string }>()
const store = useRightPanelStore()
const revert = useRevertTurn(() => props.worktree)
const previewRevert = ref(false)
const undo = ref<{ agent: string; turn: number } | null>(null)
async function applyRevert(agent: string, turn: number) {
  try {
    const result = await revert.mutateAsync({ agent, turn })
    undo.value = { agent, turn: result.undoTurn }; previewRevert.value = false
  } catch { /* Render the mutation error. */ }
}
const source = computed(() => store.diffSource)
const diff = useDiff(() => props.worktree, source)
const visible = computed(() => store.activeTab === 'diff')
const turns = useDiffTurns(() => props.worktree, () => visible.value)
const commits = useDiffCommits(() => props.worktree)
const sessions = useSessionStore()
const sessionId = computed(() => sessions.currentSession?.localId ?? '')
const review = useReviewNotes(sessionId)
const drafts = computed(() => review.notes.data.value?.filter(note => ['draft', 'reopened'].includes(note.status)) ?? [])
const visibleNotes = computed(() => review.notes.data.value?.filter(note => note.status !== 'archived') ?? [])
const selection = ref<{ file: DiffFile; side: 'old' | 'new'; start: number; end: number } | null>(null)
const body = ref('')
const noteError = ref('')
function selectLine(row: Row, line: DiffLine, event: MouseEvent, column: number) {
  const chosen = line.kind === 'delete' || (split.value && column === 0) ? 'old' : 'new'
  const number = chosen === 'old' ? line.oldLine : line.newLine
  if (number === null) return
  if (event.shiftKey && selection.value?.file === row.file && selection.value.side === chosen) selection.value.end = number
  else selection.value = { file: row.file, side: chosen, start: number, end: number }
}
async function saveNote() {
  if (!selection.value || !sessionId.value) return
  const { file, side, start, end } = selection.value
  const startLine = Math.min(start, end); const endLine = Math.max(start, end)
  const lines = file.hunks.flatMap(hunk => hunk.lines).filter(line => {
    const n = side === 'old' ? line.oldLine : line.newLine
    return n !== null && n >= startLine && n <= endLine
  })
  if (lines.length !== endLine - startLine + 1) { noteError.value = t('shell.diff.contiguous'); return }
  try {
    await review.add.mutateAsync({ sessionLocalId: sessionId.value, agentLocalId: source.value.kind === 'turn' ? source.value.agent : null, worktreePath: props.worktree, source: source.value, file: file.file, side, startLine, endLine, snippet: lines.map(line => line.text).join('\n'), body: body.value })
    selection.value = null; body.value = ''; noteError.value = ''
  } catch (error) { noteError.value = String(error) }
}
async function sendNotes() {
  try {
    const ids = drafts.value.map(note => note.id)
    const message = await review.compose.mutateAsync(ids)
    store.pendingReview = { session: sessionId.value, text: message, ids }
  } catch (error) { noteError.value = String(error) }
}
const split = ref(false)
const collapsed = ref(new Set<string>())
const search = ref('')
const searchInput = ref<HTMLInputElement>()
const list = ref<VListHandle>()
const selectedSource = computed({
  get: () => JSON.stringify(source.value),
  set: value => { store.diffSource = JSON.parse(value) as DiffSource },
})
type Cell = { id: string; line: DiffLine }
type Row = { id: string; file: DiffFile; header?: string; cells?: Array<Cell | null>; fileHeader?: boolean }
/** Split view puts each run of deletions beside the additions replacing it. */
function pairCells(cells: Cell[]): Array<Array<Cell | null>> {
  const paired: Array<Array<Cell | null>> = []
  for (let i = 0; i < cells.length;) {
    if (cells[i]!.line.kind === 'context') { paired.push([cells[i]!, cells[i]!]); i++; continue }
    const removed: Cell[] = []; const added: Cell[] = []
    while (cells[i]?.line.kind === 'delete') removed.push(cells[i++]!)
    while (cells[i]?.line.kind === 'add') added.push(cells[i++]!)
    for (let n = 0; n < Math.max(removed.length, added.length); n++) paired.push([removed[n] ?? null, added[n] ?? null])
  }
  return paired
}
const rows = computed<Row[]>(() => (diff.data.value?.files ?? []).flatMap(file => {
  const result: Row[] = [{ id: file.file, file, fileHeader: true }]
  if (!collapsed.value.has(file.file)) file.hunks.forEach((hunk, h) => {
    result.push({ id: `${file.file}:${h}`, file, header: hunk.header })
    const cells = hunk.lines.map((line, l): Cell => ({ id: `${file.file}:${h}:${l}`, line }))
    const grouped = split.value ? pairCells(cells) : cells.map(cell => [cell])
    grouped.forEach((group, g) => result.push({ id: `${file.file}:${h}:row:${g}`, file, cells: group }))
  })
  return result
}))
function toggle(file: string) {
  const next = new Set(collapsed.value)
  if (next.has(file)) next.delete(file); else next.add(file)
  collapsed.value = next
}
let unmounted = false
const tokens = ref<Record<string, Token[]>>({})
const MAX_HIGHLIGHTED_LINES = 3000
watch(() => diff.data.value, async value => {
  const output: typeof tokens.value = {}
  for (const file of value?.files ?? []) {
    const relevant = file.hunks.flatMap((hunk, h) => hunk.lines.map((line, l) => ({ id: `${file.file}:${h}:${l}`, text: line.text })))
    if (!relevant.length || relevant.length > MAX_HIGHLIGHTED_LINES) continue
    let index = 0
    for await (const lines of highlightLines(relevant.map(line => line.text), file.file)) {
      if (diff.data.value !== value || unmounted) return
      for (const line of lines) output[relevant[index++]!.id] = line
    }
    if (diff.data.value !== value || unmounted) return
  }
  if (diff.data.value === value) tokens.value = output
}, { immediate: true })
const lastMatch = ref(-1)
function matches(cell: Cell | null) {
  return !!search.value && !!cell?.line.text.toLowerCase().includes(search.value.toLowerCase())
}
watch(search, () => { lastMatch.value = -1 })
function findNext() {
  if (!search.value) return
  const found = rows.value.flatMap((row, index) => row.cells?.some(matches) ? [index] : [])
  const index = found.find(index => index > lastMatch.value) ?? found[0]
  if (index !== undefined) { lastMatch.value = index; list.value?.scrollToIndex(index, { align: 'center' }) }
}
function keydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f' && visible.value) {
    event.preventDefault(); searchInput.value?.focus()
  }
}
onMounted(() => window.addEventListener('keydown', keydown))
onBeforeUnmount(() => {
  unmounted = true
  window.removeEventListener('keydown', keydown)
})
watch(source, () => { previewRevert.value = false; selection.value = null; collapsed.value = new Set() })
watch(() => props.worktree, () => { store.diffSource = { kind: 'uncommitted' }; undo.value = null; revert.reset() })
// The panel remembers its source for longer than turn snapshots are kept.
watch(() => [source.value, turns.data.value, turns.isFetching.value] as const, ([current, known, fetching]) => {
  if (current.kind !== 'turn' || !known || fetching) return
  if (!known.some(turn => turn.agentLocalId === current.agent && turn.turn === current.turn)) store.diffSource = { kind: 'uncommitted' }
}, { immediate: true })
/** A committed change is only in the branch diff; an uncommitted one is only in the other. */
async function reveal(request: NonNullable<typeof store.revealFile>) {
  const { file, sources } = request
  for (const kind of sources) {
    store.diffSource = { kind }
    await nextTick()
    await diff.refetch()
    if (unmounted || store.revealFile !== request || source.value.kind !== kind) return
    const index = rows.value.findIndex(row => row.fileHeader && row.file.file === file)
    if (index === -1) continue
    await nextTick()
    list.value?.scrollToIndex(index)
    break
  }
  store.revealFile = null
}
watch(() => store.revealFile, request => { if (request) void reveal(request) }, { immediate: true })
// The pane stays mounted behind other tabs to keep its place, but stops polling there.
watch(visible, shown => {
  if (!shown) return
  void turns.refetch()
  if (diff.isStale.value && !store.revealFile) void diff.refetch()
})
/** The file's path in the worktree, or null when there is nothing there to open. */
function openablePath(file: DiffFile): string | null {
  const prefix = diff.data.value?.prefix ?? ''
  if (file.status === 'D' || !file.file.startsWith(prefix)) return null
  return pathWithin(props.worktree, file.file.slice(prefix.length))
}
// A finished turn changes the worktree and completes its own diff.
watch(() => Math.max(0, ...(turns.data.value ?? []).map(turn => turn.endedAt ?? 0)), (now, before) => {
  if (before && now > before && (source.value.kind === 'uncommitted' || source.value.kind === 'turn')) void diff.refetch()
})
</script>

<template>
  <section class="h-full min-h-0 flex flex-col text-xs">
    <div class="p-3 space-y-2 border-b">
      <div class="flex gap-2">
        <select v-model="selectedSource" class="min-w-0 flex-1 bg-background border rounded p-1.5" :aria-label="t('shell.diff.source')">
          <option :value="JSON.stringify({ kind: 'uncommitted' })">{{ t('shell.diff.uncommitted') }}</option>
          <option :value="JSON.stringify({ kind: 'branch' })">{{ t('shell.diff.branch') }}</option>
          <option v-for="turn in turns.data.value" :key="`${turn.agentLocalId}:${turn.turn}`" :value="JSON.stringify({ kind: 'turn', agent: turn.agentLocalId, turn: turn.turn })">
            {{ t('shell.diff.turn', { n: turn.turn }) }} · {{ new Date(turn.startedAt).toLocaleString() }} {{ turn.otherWritersDetected ? '· ' + t('shell.diff.otherWriters') : '' }}
          </option>
          <option v-for="commit in commits.data.value" :key="commit.sha" :value="JSON.stringify({ kind: 'commit', sha: commit.sha })">{{ commit.sha.slice(0, 7) }} {{ commit.subject }}</option>
        </select>
        <button class="border rounded px-2" @click="diff.refetch()">{{ t('shell.diff.refresh') }}</button>
      </div>
      <div class="flex gap-2 items-center">
        <input ref="searchInput" v-model="search" class="min-w-0 flex-1 border rounded p-1.5 bg-background" :placeholder="t('shell.diff.find')" @keydown.enter="findNext" />
        <label class="flex gap-1"><input v-model="split" type="checkbox" />{{ t('shell.diff.split') }}</label>
      </div>
      <div v-if="source.kind === 'turn'" class="space-y-2">
        <button class="border rounded px-2 py-1" :disabled="!diff.data.value?.files.length || diff.isFetching.value" @click="previewRevert = !previewRevert">{{ t('shell.diff.revert') }}</button>
        <div v-if="previewRevert" class="border p-2 rounded">
          <p>{{ t('shell.diff.revertPreview') }}</p>
          <ul><li v-for="file in diff.data.value?.files" :key="file.file">{{ file.file }}</li></ul>
          <button :disabled="revert.isPending.value" class="border rounded px-2 py-1" @click="applyRevert(source.agent, source.turn)">{{ t('shell.diff.confirmRevert') }}</button>
        </div>
      </div>
      <button v-if="undo" :disabled="revert.isPending.value" class="underline" @click="applyRevert(undo.agent, undo.turn)">{{ t('shell.diff.undoRevert') }}</button>
      <p v-if="revert.error.value" role="alert" class="text-destructive">{{ revert.error.value.message }}</p>
      <p v-if="diff.data.value">{{ diff.data.value.files.length }} {{ t('shell.diff.files') }} · <span class="text-green-500">+{{ diff.data.value.additions }}</span> <span class="text-red-500">−{{ diff.data.value.deletions }}</span></p>
      <p v-if="diff.data.value?.truncated" class="text-amber-500">{{ t('shell.diff.truncated') }}</p>
      <div class="max-h-28 overflow-auto">
        <button v-for="file in diff.data.value?.files" :key="file.file" class="block w-full text-left truncate hover:underline" @click="list?.scrollToIndex(rows.findIndex(r => r.fileHeader && r.file.file === file.file))">{{ file.file }} <span class="text-green-500">+{{ file.additions }}</span> <span class="text-red-500">−{{ file.deletions }}</span></button>
      </div>
    </div>
    <p v-if="diff.isPending.value" class="p-3">{{ t('shell.diff.loading') }}</p>
    <p v-else-if="diff.error.value" class="p-3 text-destructive" role="alert">{{ diff.error.value.message }}</p>
    <p v-else-if="!rows.length" class="p-3 text-muted-foreground">{{ t('shell.diff.empty') }}</p>
    <VList v-else ref="list" :data="rows" class="flex-1 min-h-0">
      <template #default="{ item }">
        <div v-if="item.fileHeader" class="flex items-center bg-muted border-y">
          <button class="min-w-0 flex-1 break-words text-left p-2 font-medium" @click="toggle(item.file.file)">
            {{ collapsed.has(item.file.file) ? '▸' : '▾' }} {{ item.file.oldFile ? item.file.oldFile + ' → ' : '' }}{{ item.file.file }}
            <span v-if="item.file.binary"> · {{ t('shell.diff.binary') }}</span><span v-if="item.file.truncated"> · {{ t('shell.diff.truncated') }}</span>
          </button>
          <button v-if="openablePath(item.file)" class="mr-4 grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" :title="t('shell.file.open')" :aria-label="`${t('shell.file.open')}: ${item.file.file}`" @click="store.openFile(openablePath(item.file)!)"><FileText class="size-3.5" /></button>
        </div>
        <div v-else-if="item.header" class="px-2 py-1 text-muted-foreground bg-muted/30 font-mono">{{ item.header }}</div>
        <div v-else-if="item.cells" class="font-mono min-h-5 whitespace-pre" :class="split ? 'grid grid-cols-2' : 'flex'">
          <div v-for="(cell, column) in item.cells" :key="column" class="flex min-w-0 overflow-x-auto" :class="[split ? 'border-r border-border/30' : 'w-full', cell?.line.kind === 'add' ? 'bg-green-500/10' : cell?.line.kind === 'delete' ? 'bg-red-500/10' : '', matches(cell) ? 'outline outline-1 outline-yellow-500 -outline-offset-1' : '']">
            <template v-if="cell">
              <button class="text-muted-foreground select-none w-14 shrink-0 text-right pr-2 hover:bg-primary/20" :aria-label="t('shell.diff.selectLines')" @click="selectLine(item, cell.line, $event, column)">{{ split ? (column === 0 ? cell.line.oldLine : cell.line.newLine) : `${cell.line.oldLine ?? ''} ${cell.line.newLine ?? ''}` }}</button>
              <span class="pr-2">{{ cell.line.kind === 'add' ? '+' : cell.line.kind === 'delete' ? '−' : ' ' }}</span>
              <code><template v-if="tokens[cell.id]"><span v-for="(token, i) in tokens[cell.id]" :key="i" :style="{ color: token.color }">{{ token.content }}</span></template><template v-else>{{ cell.line.text }}</template></code>
            </template>
          </div>
        </div>
      </template>
    </VList>
    <div v-if="sessionId" class="border-t p-3 space-y-2 max-h-64 overflow-auto">
      <p class="text-muted-foreground">{{ t('shell.diff.selectLines') }}</p>
      <div v-if="selection" class="space-y-2">
        <p>{{ `${selection.file.file}:${Math.min(selection.start, selection.end)}` }}–{{ Math.max(selection.start, selection.end) }} ({{ selection.side }})</p>
        <textarea v-model="body" class="w-full border rounded bg-background p-2" :placeholder="t('shell.diff.note')" />
        <button class="border rounded px-2 py-1" :disabled="!body.trim() || review.add.isPending.value" @click="saveNote">{{ t('shell.diff.addNote') }}</button>
      </div>
      <p v-if="noteError" role="alert" class="text-destructive">{{ noteError }}</p>
      <div v-for="note in visibleNotes" :key="note.id" class="border rounded p-2">
        <p class="font-mono truncate">{{ `${note.file}:${anchorReviewNote(note, diff.data.value?.files ?? []).line}` }} · {{ note.status }}</p>
        <p v-if="diff.data.value && anchorReviewNote(note, diff.data.value?.files ?? []).outdated" class="text-amber-500">{{ t('shell.diff.outdated') }}</p>
        <p class="whitespace-pre-wrap">{{ note.body }}</p>
        <button v-if="!['resolved', 'addressed'].includes(note.status)" class="underline" @click="review.setStatus.mutate({ id: note.id, status: 'addressed' })">{{ t('shell.diff.resolve') }}</button>
        <button v-else class="underline" @click="review.setStatus.mutate({ id: note.id, status: 'reopened' })">{{ t('projectActions.cleanupEvidence.reopen') }}</button>
      </div>
      <button v-if="drafts.length" class="border rounded px-2 py-1" :disabled="review.compose.isPending.value || !!store.pendingReview" @click="sendNotes">{{ t('shell.diff.sendNotes', { n: drafts.length }) }}</button>
    </div>
  </section>
</template>
