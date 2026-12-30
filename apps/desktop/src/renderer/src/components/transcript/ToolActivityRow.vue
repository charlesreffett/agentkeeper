<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, ChevronRight, Copy, Loader2 } from '@/components/icons/app-icons'
import { type ActivityItem, activityLabel, describeActivity, displayCommand } from '@shared/transcript-grouping'
import { useToolOutput } from '@/composables/useToolOutput'
import { formatElapsed } from '@/lib/toolResultText'
import FileLink from './FileLink.vue'
import { useAgentLinks } from '@/composables/useAgentLinks'
import { useFileLinks } from '@/composables/useFileLinks'
import { useRightPanelStore } from '@/stores/rightPanel'
import { formatters, t } from '@/i18n'

const props = defineProps<{ item: ActivityItem; running?: boolean }>()

// Large outputs stall layout in the virtual list; reveal the rest on demand.
const PREVIEW_CHARS = 8000

const open = ref(false)
const showAll = ref(false)
const copied = ref(false)

const description = computed(() => describeActivity(t, props.item))
const verb = computed(() => props.running ? description.value.runningVerb : description.value.verb)
const monospace = computed(() => description.value.kind === 'command' || description.value.kind === 'file')

const input = computed(() => {
  const block = props.item.block
  return block.type === 'tool_use' && block.input && typeof block.input === 'object' && !Array.isArray(block.input)
    ? block.input as Record<string, unknown>
    : {}
})

const links = useFileLinks()
const file = computed(() => {
  if (description.value.kind !== 'file' || !description.value.detail) return null
  const offset = input.value['offset']
  return links.locate({ path: description.value.detail, ...(typeof offset === 'number' && offset > 0 ? { line: offset } : {}) })
})

const rightPanel = useRightPanelStore()
const agentLinks = useAgentLinks()
const agents = computed(() => agentLinks.find(props.item))

const output = useToolOutput(() => props.item.result, () => open.value)
const exitCode = computed(() => props.item.result?.exit_code ?? null)
const failed = computed(() => !!props.item.result?.is_error)

const status = computed(() => {
  if (props.running) return t('sessions.tool.running')
  if (!props.item.result) return t('sessions.tool.noResult')
  if (exitCode.value !== null) return exitCode.value === 0 ? t('sessions.tool.success') : t('sessions.tool.exitCode', { code: exitCode.value })
  return failed.value ? t('sessions.tool.failed') : t('sessions.tool.success')
})

const elapsed = computed(() => props.item.durationMs !== null && props.item.durationMs >= 1000
  ? formatElapsed(props.item.durationMs)
  : null)

const fullCommand = computed(() => {
  const command = input.value['command'] ?? input.value['cmd']
  return typeof command === 'string' ? displayCommand(command) : ''
})

interface DiffLine { sign: '-' | '+'; text: string }

const diffLines = computed((): DiffLine[] | null => {
  const edits = Array.isArray(input.value['edits'])
    ? input.value['edits'] as Array<Record<string, unknown>>
    : [input.value]
  const lines: DiffLine[] = []
  for (const edit of edits) {
    if (typeof edit['old_string'] !== 'string' || typeof edit['new_string'] !== 'string') continue
    for (const text of edit['old_string'].split('\n')) lines.push({ sign: '-', text })
    for (const text of edit['new_string'].split('\n')) lines.push({ sign: '+', text })
  }
  return lines.length ? lines : null
})

const writtenContent = computed(() => typeof input.value['content'] === 'string' ? input.value['content'] : null)

const otherInput = computed(() => {
  if (description.value.kind !== 'other') return null
  if (!Object.keys(input.value).length) return null
  return JSON.stringify(input.value, null, 2)
})

const shownOutput = computed(() => showAll.value ? output.value : output.value.slice(0, PREVIEW_CHARS))
const truncated = computed(() => output.value.length > PREVIEW_CHARS && !showAll.value)

async function copyOutput() {
  const text = description.value.kind === 'command' ? `$ ${fullCommand.value}\n${output.value}` : output.value
  await navigator.clipboard.writeText(text)
  copied.value = true
  setTimeout(() => { copied.value = false }, 1200)
}
</script>

<template>
  <div class="min-w-0">
    <div class="group/row relative flex w-full min-w-0 items-center gap-1.5 py-0.5 text-left text-sm text-muted-foreground hover:text-foreground select-none">
      <!-- Covers the row, so the file link can sit in it without nesting controls. -->
      <button
        type="button"
        class="absolute inset-0 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :aria-expanded="open"
        :aria-label="activityLabel(t, verb, description.detail)"
        :title="file ? undefined : description.detail ?? undefined"
        @click="open = !open"
      />
      <Loader2 v-if="running" class="size-3 shrink-0 animate-spin" />
      <span class="shrink-0 text-foreground/80">{{ verb }}</span>
      <FileLink v-if="file" :target="file" class="relative truncate min-w-0 font-mono text-xs hover:underline" :title="description.detail ?? undefined">{{ description.detail }}</FileLink>
      <span v-else-if="agents.length" class="relative flex min-w-0 gap-2">
        <button
          v-for="agent in agents"
          :key="agent.target.subagent?.toolUseId ?? agent.target.agentLocalId"
          type="button"
          class="min-w-0 cursor-pointer truncate rounded text-foreground/80 underline decoration-border underline-offset-2 hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :title="t('shell.agent.open', { name: agent.name })"
          @click="rightPanel.openAgent(agent.target)"
        >{{ agent.name }}</button>
      </span>
      <span
        v-else-if="description.detail"
        class="truncate min-w-0"
        :class="monospace ? 'font-mono text-xs' : ''"
      >{{ description.detail }}</span>
      <span v-if="failed" class="shrink-0 text-xs text-destructive">
        {{ exitCode !== null ? t('sessions.tool.exitShort', { code: exitCode }) : t('sessions.tool.failedShort') }}
      </span>
      <span v-if="elapsed" class="shrink-0 text-xs tabular-nums text-muted-foreground/60">{{ elapsed }}</span>
      <ChevronRight
        class="size-3 shrink-0 transition-[transform,opacity] duration-150"
        :class="open ? 'rotate-90 opacity-100' : 'opacity-0 group-hover/row:opacity-100'"
      />
    </div>

    <div v-if="open" class="mt-1 mb-2 overflow-hidden rounded-md border border-border/50 bg-muted/20 text-xs">
      <div class="max-h-80 overflow-auto overscroll-contain">
        <pre v-if="description.kind === 'command'" class="m-0 px-3 py-2.5 font-mono leading-relaxed text-muted-foreground whitespace-pre-wrap break-words select-text"><span class="text-foreground/50 select-none">$ </span><span class="text-foreground/90">{{ fullCommand }}</span><template v-if="shownOutput">{{ '\n' + shownOutput }}</template></pre>

        <div v-else-if="diffLines" class="py-1.5 font-mono leading-relaxed select-text">
          <div
            v-for="(line, index) in diffLines"
            :key="index"
            class="px-3 whitespace-pre-wrap break-words"
            :class="line.sign === '-' ? 'bg-destructive/10 text-destructive/90' : 'bg-success/10 text-success'"
          ><span class="select-none opacity-60">{{ line.sign }} </span>{{ line.text }}</div>
        </div>

        <pre v-else-if="writtenContent !== null" class="m-0 px-3 py-2.5 font-mono leading-relaxed text-muted-foreground whitespace-pre-wrap break-words select-text">{{ writtenContent }}</pre>

        <template v-else>
          <pre v-if="otherInput" class="m-0 px-3 py-2.5 font-mono leading-relaxed text-muted-foreground/80 whitespace-pre-wrap break-words select-text border-b border-border/40">{{ otherInput }}</pre>
          <pre v-if="shownOutput" class="m-0 px-3 py-2.5 font-mono leading-relaxed text-muted-foreground whitespace-pre-wrap break-words select-text">{{ shownOutput }}</pre>
        </template>

        <button
          v-if="truncated && (description.kind === 'command' || (!diffLines && writtenContent === null))"
          type="button"
          class="mx-3 mb-2 text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
          @click="showAll = true"
        >{{ t('sessions.tool.showAll', { count: formatters.number(output.length) }, output.length) }}</button>
      </div>

      <footer class="flex items-center gap-2 border-t border-border/40 px-3 py-1.5 text-[11px] text-muted-foreground">
        <span :class="failed ? 'text-destructive' : ''">{{ status }}</span>
        <span v-if="item.result && !output.trim()" class="text-muted-foreground/60">· {{ t('sessions.tool.noOutput') }}</span>
        <span v-if="elapsed" class="tabular-nums text-muted-foreground/60">· {{ elapsed }}</span>
        <button
          v-if="output.trim()"
          type="button"
          class="ml-auto inline-flex items-center gap-1 hover:text-foreground"
          @click="copyOutput"
        >
          <component :is="copied ? Check : Copy" class="size-3" />
          {{ copied ? t('sessions.tool.copied') : t('sessions.tool.copyOutput') }}
        </button>
      </footer>
    </div>
  </div>
</template>
